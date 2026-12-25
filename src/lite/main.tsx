import './boot-handoff';
import './shipped-fonts';
import { fitToContainer } from '../platform/device/viewport/container-fit';
import { installArtRecovery } from '../platform/async/art-recovery';
import { APP_FONT_FAMILY } from '../assets/fonts/family';
import '../ui/design/animations.css';
import '../ui/design/cursors/cursors.css';
import LiteApp from '../ui/lite/LiteApp';
import { mountApp } from '../ui/app/boot';
import { publishStoredCursorPreference } from '../ui/session/root/cursor-preference';

fitToContainer();
installArtRecovery();
publishStoredCursorPreference();
document.documentElement.style.fontFamily = APP_FONT_FAMILY;
mountApp(document.getElementById('root')!, <LiteApp />);
