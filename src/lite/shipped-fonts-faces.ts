// Registers the web edition's faces from the package's own files. Each declares `font-display: swap`,
// so text paints in the device's face until its file has loaded and keeps it where the file is missing.
import { installFontFaces } from '../assets/fonts/faces';

installFontFaces();
