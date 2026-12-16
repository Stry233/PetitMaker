/**
 * Tools about the job rather than the map: the plan, replies the user sees, skills,
 * delegation, and the job's own history. The protocol tools (`core/protocol.ts`) have no `run`: the
 * loop or the executor answers them, and they are declared here so the model is offered them.
 */
import { ASK_LIMITS } from '../../core/loop/input/ask';
import { SKILLS, type AgentSkill } from '../../skills';
import { fillTokens } from '../../../core/base/text';
import { SKILL_TOKENS, TOOL_DEFAULTS, TOOL_LIMITS } from '../defaults';
import { corners } from '../geometry';
import { int, list, obj, oneOf, req, str } from '../schema';
import { defineTool } from '../spec';
import { bringBackOne, ownStep, takeBackOne, type OwnStep } from '../stroke';

export const updatePlanTool = defineTool({
  description: 'Set stages for substantial dependent work or when the user asks for a plan. Use short labels covering only requested outcomes. To report progress on an existing plan, send completedStages alone, the number of consecutive stages already finished. This updates progress without editing the map or running a scorecard. Compact tasks can be built directly.',
  input: obj({
    stages: list(obj({ label: req(str()) }), { minItems: 1 }),
    completedStages: int({ min: 0, description: 'Number of consecutive completed stages in the existing plan. Send without stages; verify existing work before marking it complete.' }),
  }),
  access: 'read',
});

export const askUserTool = defineTool({
  description: `Put up to ${ASK_LIMITS.questions} multiple-choice questions to the user and wait for the answers, once in a job and only before your first edit. Ask only where the order leaves open a choice that changes the whole build (its theme or style, its scale, which of several places) and that neither the order, the map context nor the annotations settle; never ask what the order already says, and choose every routine detail yourself. Each question is one short sentence in the user's language with ${ASK_LIMITS.minOptions} to ${ASK_LIMITS.maxOptions} short, distinct answers a user can pick at a glance; the user may type an answer of their own instead, and the panel adds a last answer that leaves the choice to you, so never offer one of your own. The result gives each answer; where one is missing, decide it yourself. A second call, or one after an edit, is refused: decide for yourself then and say in your closing words what you assumed.`,
  input: obj({
    questions: req(list(obj({
      question: req(str({ description: 'One short sentence, in the user\'s language.' })),
      options: req(list(str(), { minItems: ASK_LIMITS.minOptions, maxItems: ASK_LIMITS.maxOptions, description: 'The answers offered, a few words each.' })),
    }), { minItems: 1, maxItems: ASK_LIMITS.questions })),
  }),
  access: 'read',
});

export const suggestReplyTool = defineTool({
  // The inline composer fits about 30 Latin characters or 15 full-width glyphs.
  description: "When your closing message leaves ONE obvious next step (a yes/no offer, a single natural follow-up), call this with the short reply the user would most likely send, in the user's own language. It appears as a one-tap suggestion inside their reply box, which shows about 30 characters in a Latin script and about 15 in Chinese, Japanese or Korean and simply cuts off what does not fit — so keep it to a few words. Skip it whenever the next step is genuinely open.",
  input: obj({ reply: req(str({ description: 'The predicted user reply, verbatim-sendable. A few words: ~30 Latin characters, ~15 CJK.' })) }),
  access: 'read',
});

/** The skill catalogue as list_skills answers it: methods first, then style set pieces, a kind with no skill left out. */
function listSkills(): string {
  const group = (header: string, kind: AgentSkill['kind']): string[] => {
    const rows = Object.entries(SKILLS).filter(([, s]) => s.kind === kind).map(([name, s]) => `- ${name}: ${s.description}`);
    return rows.length > 0 ? [[header, ...rows].join('\n')] : [];
  };
  return [
    ...group('METHOD skills (transferable craft, compose with any request):', 'method'),
    ...group('STYLE set pieces (reference layouts for specific aesthetics):', 'style'),
  ].join('\n\n');
}

/** The skills by name, as `list_skills` answers. */
export const skillsListing = (): string => `Available skills:\n${listSkills()}\nUse load_skill to get the full playbook.`;

export const listSkillsTool = defineTool({
  description: 'List the available build playbooks (proven multi-step recipes for villages, hills, rivers…). Cheap — call it when the user asks for a composite scene.',
  input: obj({}),
  access: 'read',
  run: () => ({ isError: false, content: skillsListing() }),
});

/** A skill's playbook as the model reads it, its `{token}`s filled. */
export const skillText = (skill: AgentSkill): string => fillTokens(skill.body, SKILL_TOKENS).trim();

/** What a loaded playbook binds the model to, said once after one or several of them. */
export const SKILL_SCOPE = "Apply only the techniques relevant to the user's request. Preserve existing work and explicit constraints. Examples, dimensions and optional stages are not additional tasks or mandatory score targets.";

/** A skill's playbook and what it binds the model to, as `load_skill` answers. */
export const skillReading = (skill: AgentSkill): string => `${skillText(skill)}\n\n${SKILL_SCOPE}`;

export const loadSkillTool = defineTool({
  description: 'Load a technique or style reference from list_skills when relevant. Apply the parts that help the requested result; examples and optional features do not expand the task. Do not reload an already loaded skill.',
  input: obj({ name: req(str()) }),
  access: 'read',
  run(_deps, { name }) {
    const skill = SKILLS[name];
    return skill
      ? { isError: false, content: skillReading(skill), detail: { skill: { name, kind: skill.kind, title: skill.title } } }
      : { isError: true, content: `Unknown skill "${name}". Call list_skills for the catalogue.` };
  },
});

const briefItems = (description: string) => list(str(), { maxItems: 8, description });

/** The helper this spawns runs its own writes in a fresh context, so this one approval covers that
 *  whole burst and is the only place a user in checkpoint oversight can decline it. */
export const delegateTaskTool = defineTool({
  description: `Hand one region of a job of several regions to a helper, which builds it on the same map while the others build theirs. Build the shared ground and paths yourself first. A helper for one place starts as a copy of you at this point: it has this whole conversation, the plan and what your scripts kept in S, and goes straight to building, so its brief names the place and adds only what this conversation has not settled. A district's lead starts fresh, sees none of this conversation, and its brief must say everything it needs. The helper edits only inside x1,y1..x2,y2 (inclusive corners, cut to the user's region when one is set) and cannot undo. A region of at most ${TOOL_LIMITS.placeCells} cells with no side over ${TOOL_LIMITS.placeSide} is one place, built by a helper. A larger one, up to ${TOOL_LIMITS.districtSide} on a side, is a district: it goes to a lead of its own, who plans it and builds its places. In a job of several places, every place that needs a design of its own goes to a helper, and you build what one rule fills (a field, a grove, a frame) and what joins the places. Helpers briefed in the same turn work at the same time, at most ${TOOL_LIMITS.helpersAtOnce} at once, and a round takes as long as its slowest helper, about the time you need to build two places yourself. So a round pays from three places: brief every place that is ready in one turn, up to ${TOOL_LIMITS.helpersAtOnce}, with bounds that do not overlap, and when their results are back brief a further round in your next turn, up to ${TOOL_LIMITS.helpersPerJob} over the job, only while three or more places remain. One or two you build yourself, sooner than helpers would return. A brief sent while ${TOOL_LIMITS.helpersAtOnce} are at work is not started; send it again in the next turn. Keep a brief short: what the place is, what it holds by name and where it is entered. Give no counts, sizes, spacings or positions: the helper sees the ground and works them out, and each figure in a brief is one it stops to work through. The result gives a status (done, partial, capped or failed), how many write calls landed and how many were refused or reverted, what the region gained or lost, and the helper's report. Read it instead of inspecting the region again, and look only where it names a problem.`,
  input: obj({
    label: req(str({ description: 'Short name shown to the user while the helper works, a few words, e.g. "north grove".' })),
    ...corners,
    goal: req(str({ description: 'The idea of the whole place in a sentence, then what this region is and the one thing that makes it memorable.' })),
    include: briefItems('What the place holds, each named in a few words (a building by its catalogId), with no count, size, spacing or position.'),
    preserve: briefItems('What must be kept as it is, one short phrase each.'),
    interfaces: str({ description: 'How the region meets its neighbours: entry cells, the ground level at its edges.' }),
    skills: list(oneOf(() => Object.keys(SKILLS)), { maxItems: 3, description: 'Skills the helper loads before it builds.' }),
    done: briefItems('Only a check the user\'s order itself sets for this place. Leave it out otherwise: every place is finished when it is built to its edges and its way in is joined.'),
  }),
  access: 'wide',
  example: 'label: "north grove", x1: 10, y1: 10, x2: 30, y2: 24, goal: "An oak grove around a small clearing."',
});

const historySteps = int({ min: 1, max: 10 });

/** `undo` and `redo` move the shared history, which holds the user's own edits beside the job's:
 *  below its undo floor, and above it wherever the user edited while the job ran. Both take only
 *  steps the history recorded as the assistant's (`stroke.ts:ownStep`), selections included, a running script only
 *  that script's own, and stop at the floor, so they ask as any edit of the job does. One map undo or redo
 *  may take several entries while it restores the map's legality, so a step that crosses either bound
 *  is taken straight back. */
export const undoTool = defineTool({
  description: `Undo the last N steps (default ${TOOL_DEFAULTS.historySteps}). One step is everything one run_script call wrote; inside a script, undo(n) takes back single writes of that script. An edit the user made by hand is never undone: undo stops at it.`,
  input: obj({ steps: historySteps }),
  access: 'write',
  run(deps, input) {
    const steps = input.steps ?? TOOL_DEFAULTS.historySteps;
    const exec = deps.getExecutor();
    // Undo reaches only the entries this job pushed; everything below the floor is the user's own.
    const floor = deps.undoFloor?.() ?? 0;
    // A step beside the map (a selection) is judged by its author as a map entry is: one the user made stands, with everything beneath it.
    const mine: OwnStep = ownStep(deps);
    let n = 0;
    let held = false;
    let foreign = false;
    let busy = false;
    const back = (until: number, most: number): number => {
      let taken = 0;
      while (taken < most && exec.historyDepth() > Math.max(until, floor)) {
        // The newest step that is not the assistant's own, and everything beneath it, is out of reach.
        const went = takeBackOne(exec, mine, false, deps.takenBack);
        if (went === 'foreign') foreign = true;
        if (went === 'held') busy = true;
        if (went !== 'taken') break;
        if (exec.historyDepth() < floor) { bringBackOne(exec, mine, deps.takenBack); held = true; break; }
        taken++;
      }
      return taken;
    };
    // From the wire a step is one whole script run; a script's own undo counts single writes.
    const session = deps.script;
    const byRun = session !== undefined && !session.running && session.runs.length > 0;
    let runs = 0;
    if (byRun) {
      while (runs < steps && session.runs.length > 0 && !held && !foreign && !busy) {
        const from = session.runs.pop()!;
        const taken = back(from, Infinity);
        // A run a step of someone else's stands on is still there to undo once that step is gone.
        if (foreign || busy) session.runs.push(from);
        if (taken === 0) continue;
        session.undone.push(taken);
        n += taken;
        runs++;
      }
    } else n = back(-Infinity, steps);
    const note = held ? ' The next step would also take back edits from before this job, so it was left.'
      : busy ? ' The user is editing the map just now, so the next step was left. Make the same call again.'
      : foreign ? ` The next step back is not ${deps.work ? 'this script\'s' : 'the assistant\'s'} own: an edit or a selection made by hand, or other work. It was left, with everything beneath it.` : '';
    return { isError: false, content: byRun ? `Undid ${runs} script run(s), ${n} write(s) in all.${note}` : `Undid ${n} step(s).${note}` };
  },
});

export const redoTool = defineTool({
  description: `Redo the last N steps your own undo took back (default ${TOOL_DEFAULTS.historySteps}). A step the user undid is never redone: redo stops at it.`,
  input: obj({ steps: historySteps }),
  access: 'write',
  run(deps, input) {
    const steps = input.steps ?? TOOL_DEFAULTS.historySteps;
    const exec = deps.getExecutor();
    const mine: OwnStep = ownStep(deps);
    // Redo brings back only the entries this job's own undo took back (`deps.takenBack`), and stops at the first step that is not one.
    const forward = (most: number): number => {
      let taken = 0;
      while (taken < most && bringBackOne(exec, mine, deps.takenBack)) taken++;
      return taken;
    };
    // What stopped a redo short, read from the history as it stands.
    const note = (): string => (exec.getRedoEntries().length === 0 ? ''
      : exec.heldOpen() ? ' The user is editing the map just now, so the next step was left. Make the same call again.'
        : ' The next step forward was not taken back by your own undo: it was undone by hand or by other work, so it was left for whoever undid it, with everything after it.');
    const session = deps.script;
    if (session !== undefined && !session.running && session.undone.length > 0) {
      let runs = 0, n = 0;
      while (runs < steps && session.undone.length > 0) {
        const depth = exec.historyDepth();
        const owed = session.undone.pop()!;
        const taken = forward(owed);
        // A run a step of someone else's stands before is still there to redo once that step is back.
        if (taken === 0) { session.undone.push(owed); break; }
        session.runs.push(depth);
        n += taken;
        runs++;
      }
      return { isError: false, content: `Redid ${runs} script run(s), ${n} write(s) in all.${runs < steps ? note() : ''}` };
    }
    const n = forward(steps);
    return { isError: false, content: `Redid ${n} step(s).${n < steps ? note() : ''}` };
  },
});
