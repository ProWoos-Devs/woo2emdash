const useColor = process.stderr.isTTY && !process.env.NO_COLOR;
const ESC = String.fromCharCode(27);
const paint = (code: string, s: string) => (useColor ? `${ESC}[${code}m${s}${ESC}[0m` : s);

export const log = {
	info: (msg: string) => console.error(paint("36", "i ") + msg),
	ok: (msg: string) => console.error(paint("32", "+ ") + msg),
	warn: (msg: string) => console.error(paint("33", "! ") + msg),
	error: (msg: string) => console.error(paint("31", "x ") + msg),
	step: (msg: string) => console.error(paint("1", msg)),
};
