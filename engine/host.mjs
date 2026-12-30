// Which kind of computer Vanta runs on, so the same code can call it by its name. VANTA_HOST=mac is only for tests on another system.
export const MAC = process.platform === "darwin" || process.env.VANTA_HOST === "mac";
export const HOST = MAC ? "mac" : "pc", BOX = MAC ? "Mac" : "PC"; // HOST is also the start of its file tools' names: mac_read, pc_read
/** The page's texts are written for a PC. On a Mac they say Mac. */
export const inOurWords = (text) => MAC ? text.replace(/\b(your|the|this) (?:Windows )?PC\b/gi, "$1 Mac").replaceAll('<span class="q">PC</span>', '<span class="q">Mac</span>') : text;
