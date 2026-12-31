/** Tells whether a text brings a color of its own. */
const HEX = "#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\\w-])";
const FUNCTION = "(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\\(";
const VALUE = new RegExp(`${HEX}|${FUNCTION}\\s*[\\d.]|color-mix\\(`, "i");

/** The names CSS has for colors. */
const NAMES = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen
darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray
darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia
gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender
lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink
lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta
maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise
mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red
rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow
springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(/\s+/);
const IN_CSS = new RegExp(`${HEX}|${FUNCTION}|color-mix\\(|(?<![\\w-])(?:${NAMES.join("|")})(?![\\w-])`, "i");

/** For any text: only what cannot be read as words. */
export const hasColorValue = (text) => VALUE.test(text);

/** For the value of something that takes a color, where "red" is a color and not a word. */
export const bringsColor = (value) => IN_CSS.test(value.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, " "));

/** What may stand beside a color in a piece of CSS, so "see #123" is not taken for one. */
const CSS_WORD = /^(?:-?[\d.]+(?:px|%|r?em|deg|s|ms)?|transparent|currentcolor|solid|dashed|dotted|inset|to|at|in|srgb|left|right|top|bottom|center|circle|(?:repeating-)?(?:linear|radial|conic)-gradient|rgba?|hsla?|oklch|oklab|color-mix|calc|var|--[\w-]+|[-+*/])$/i;

export function isColorText(text) {
  if (!hasColorValue(text)) return false;
  return text
    .replace(/#[0-9a-f]{3,8}\b/gi, " ")
    .split(/[\s,()]+/)
    .filter(Boolean)
    .every((word) => CSS_WORD.test(word));
}
