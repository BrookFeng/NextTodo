//! A plugin's theme (docs/design/plugins.md#主题变量和组件): colours, fonts, a background and a few choices of
//! its look over one of NextTodo's own themes, what is written on its backgrounds readable.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Localized, PackagePath, PlaceId, Theme};
use crate::tr;

/// A theme: the values of the theme variables, in light and dark, and its look, over one of NextTodo's own.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PluginTheme {
    pub id: PlaceId,
    pub name: Localized,
    pub base: Theme,
    pub light: BTreeMap<String, String>,
    pub dark: BTreeMap<String, String>,
    /// The pictures behind the page, in light and in dark: PNG, JPEG or WebP in the package. Since 1.2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub images: Option<ThemeImages>,
    /// Its look, light and dark alike: the base's where not given. Since 1.2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub style: Option<ThemeStyle>,
    /// Fonts in the package, which `font` and `title-font` name. Since 1.2.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<ThemeFont>>")]
    pub fonts: Vec<ThemeFont>,
    /// What a task marked done sounds like, in the package: MP3 or WAV, played for 3 seconds at most.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sound: Option<PackagePath>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeImages {
    pub light: PackagePath,
    pub dark: PackagePath,
}

/// A theme's choices of the look, each the base's where not given.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub radius: Option<Radius>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cards: Option<Cards>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub edge: Option<Edge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub separators: Option<Separators>,
    /// Whose checkboxes, switches, markers of what is picked and motion, of NextTodo's own themes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub controls: Option<Theme>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub title: Option<TitleStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub icons: Option<Icons>,
}

/// How round the corners are, in pixels: of the cards up to 28, of the controls up to 20, which is round at
/// the ends, and of the dialogs up to 32.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Radius {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub card: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub control: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dialog: Option<u8>,
}

text_enum!(
    /// The groups of a list: cards inside the page's edges, or edge to edge.
    Cards { Inset = "inset", Flush = "flush" }
);

text_enum!(
    /// What is round a card: nothing, a fine line, or a line and a soft shadow.
    Edge { None = "none", Line = "line", Shadow = "shadow" }
);

text_enum!(
    /// Where the lines between rows start: under the text, or at the card's edge.
    Separators { Inset = "inset", Full = "full" }
);

text_enum!(
    /// How heavy the icons' lines are.
    Icons { Light = "light", Regular = "regular", Bold = "bold" }
);

/// The large titles: their weight, 400 to 900 in hundreds, and their tracking, -4 to 12 hundredths of their size.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TitleStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tracking: Option<i8>,
}

/// A font in the package: WOFF2, 4 MB at most, under the name `family`, of weight 100 to 900 in hundreds,
/// 400 if not given.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeFont {
    pub family: String,
    pub file: PackagePath,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub style: Option<FontStyle>,
}

text_enum!(
    FontStyle { Normal = "normal", Italic = "italic" }
);

/// The most fonts a theme brings.
const MOST_FONTS: usize = 4;

/// The variables a theme gives values for, in groups it gives all or none of: the colours, for what is
/// written on each background to be told readable; the fonts; its own accent; and the four corners of a
/// gradient behind the page.
const GROUPS: [&[&str]; 5] =
    [COLOURS, &["font"], &["title-font"], &["accent"], &["background-1", "background-2", "background-3", "background-4"]];

const COLOURS: &[&str] = &[
    "surface",
    "surface-low",
    "surface-container",
    "surface-high",
    "group",
    "text",
    "text-variant",
    "outline",
    "outline-variant",
    "warn",
    "on-warn",
    "error",
    "error-container",
];

/// The backgrounds text is written on in any theme.
const BACKGROUNDS: [&str; 5] = ["surface", "surface-low", "surface-container", "surface-high", "group"];

/// What is written on what, and the contrast it needs as WCAG measures it: 4.5 for text, 3 for that
/// written less often on the inner backgrounds, for the colours of overdue and the like and for what is
/// done, in `outline`. `primary` and `primary-container` are the accent's, the user's or the theme's: the
/// month's days are written on the container where something was done. `pages`, the backgrounds of the page
/// besides the surface, ask what it does; glass's `backdrop`, where `through`, only that the text, the titles
/// written between the cards, be read on it: nor does NextTodo's own glass keep the accent's 4.5 there.
fn readable<'a>(pages: &'a [&'a str], through: bool) -> impl Iterator<Item = (&'static str, &'a str, f64)> {
    BACKGROUNDS
        .iter()
        .map(|on| (*on, matches!(*on, "surface" | "group")))
        .chain(pages.iter().map(|on| (*on, true)))
        .flat_map(|(on, page)| {
            let mut pairs = vec![
                ("text", on, 4.5),
                ("text-variant", on, if page { 4.5 } else { 3.0 }),
                ("primary", on, 4.5),
                ("error", on, 3.0),
                ("warn", on, 3.0),
            ];
            if page {
                pairs.push(("outline", on, 3.0));
            }
            pairs
        })
        .chain([
            ("on-warn", "warn", 4.5),
            ("error", "error-container", 4.5),
            ("text", "primary-container", 4.5),
            ("text-variant", "primary-container", 3.0),
        ])
        .chain(through.then_some([("text", BACKDROP, 4.5), ("text-variant", BACKDROP, 4.5)]).into_iter().flatten())
}

/// How light a tone is, CIE L*, as WCAG measures it.
fn tone(tone: f64) -> f64 {
    ((tone + 16.0) / 116.0).powi(3)
}

/// How light the accent's colours are, in light and in dark: every accent's primary is Material's tone 40
/// and 80, its container 90 and 30 (apps/web/src/domain/accent.ts).
fn accent(dark: bool) -> [(&'static str, f64); 2] {
    if dark {
        [("primary", tone(80.0)), ("primary-container", tone(30.0))]
    } else {
        [("primary", tone(40.0)), ("primary-container", tone(90.0))]
    }
}

/// What glass shows behind its cards where the theme gives no background of its own: the accent's
/// gradient, as dark as it gets in light and as light as it gets in dark (`backdrop` in
/// apps/web/src/domain/accent.ts).
const BACKDROP: &str = "backdrop";
fn backdrop(dark: bool) -> f64 {
    tone(if dark { 32.0 } else { 84.0 })
}

impl PluginTheme {
    /// Whether it uses what came in API 1.2.
    pub(super) fn since_1_2(&self) -> bool {
        let added = |name: &String| matches!(name.as_str(), "title-font" | "accent") || name.starts_with("background-");
        self.base == Theme::Glass
            || self.images.is_some()
            || self.style.is_some()
            || !self.fonts.is_empty()
            || self.sound.is_some()
            || self.light.keys().any(added)
    }

    /// Every file it names, for the package to have.
    pub fn files(&self) -> impl Iterator<Item = &PackagePath> {
        self.images.iter().flat_map(|i| [&i.light, &i.dark]).chain(self.fonts.iter().map(|f| &f.file)).chain(&self.sound)
    }

    pub(super) fn check(&self) -> Result<(), String> {
        let theme = self.id.as_str();
        if !self.light.keys().eq(self.dark.keys()) {
            return Err(tr!("主题 {{theme}} 的浅色和深色须设置相同的变量", theme = theme));
        }
        for name in self.light.keys() {
            let Some(group) = GROUPS.iter().find(|g| g.contains(&name.as_str())) else {
                return Err(tr!("主题 {{theme}} 的 {{name}} 不是主题可设置的变量", theme = theme, name = name));
            };
            if let Some(missing) = group.iter().find(|n| !self.light.contains_key(**n)) {
                return Err(tr!("主题 {{theme}} 设置了 {{name}}，须同时设置 {{missing}}", theme = theme, name = name, missing = missing));
            }
        }
        let gradient = self.light.contains_key("background-1");
        if gradient && !self.light.contains_key("surface") {
            return Err(tr!("主题 {{theme}} 设置了渐变背景，须同时设置颜色：文字要在背景上看得清", theme = theme));
        }
        if gradient && self.images.is_some() {
            return Err(tr!("主题 {{theme}} 的渐变背景和背景图只能设置一种", theme = theme));
        }
        if let Some(style) = &self.style {
            style.check(theme, self.base)?;
        }
        if self.fonts.len() > MOST_FONTS {
            return Err(tr!("主题 {{theme}} 最多带 {{count}} 个字体文件", count = MOST_FONTS, theme = theme));
        }
        for f in &self.fonts {
            if !font(&f.family) || f.family.contains(',') {
                return Err(tr!("主题 {{theme}} 的字体名 {{family}} 应为一个字体名", theme = theme, family = f.family));
            }
            if f.weight.is_some_and(|w| !hundreds(w, 100)) {
                return Err(tr!("主题 {{theme}} 的字体 {{family}} 的 weight 应为 100 到 900 的整百", theme = theme, family = f.family));
            }
        }
        let pages: &[&str] = if gradient { &["background-1", "background-2", "background-3", "background-4"] } else { &[] };
        // Glass's cards and bars let what is behind them through, the accent's gradient where the theme gives
        // no background.
        let through = self.base == Theme::Glass && !gradient && self.images.is_none();
        for (values, dark) in [(&self.light, false), (&self.dark, true)] {
            let mut lightness = BTreeMap::from(accent(dark));
            lightness.insert(BACKDROP, backdrop(dark));
            for (name, value) in values {
                if matches!(name.as_str(), "font" | "title-font") {
                    if !font(value) {
                        return Err(tr!("主题 {{theme}} 的 {{name}} 应为以逗号分隔的 1 到 5 个字体名", theme = theme, name = name));
                    }
                    continue;
                }
                let Some(rgb) = color(value) else {
                    return Err(tr!("主题 {{theme}} 的 {{name}} 应为 #RRGGBB 这样的颜色", theme = theme, name = name));
                };
                // Its primary and container are as light as any accent's.
                if name != "accent" {
                    lightness.insert(name.as_str(), luminance(rgb));
                }
            }
            if !values.contains_key("surface") {
                continue;
            }
            for (text, background, needs) in readable(pages, through) {
                let (Some(&a), Some(&b)) = (lightness.get(text), lightness.get(background)) else { continue };
                let ratio = (a.max(b) + 0.05) / (a.min(b) + 0.05);
                if ratio < needs {
                    // Down, for 4.499 not to read as enough.
                    let ratio = format!("{:.2}", (ratio * 100.0).floor() / 100.0);
                    return Err(match (background == BACKDROP, dark) {
                        (true, true) => tr!(
                            "主题 {{theme}} 的深色中 {{text}} 在主题色生成的渐变背景上的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            ratio = ratio,
                            needs = needs
                        ),
                        (true, false) => tr!(
                            "主题 {{theme}} 的浅色中 {{text}} 在主题色生成的渐变背景上的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            ratio = ratio,
                            needs = needs
                        ),
                        (false, true) => tr!(
                            "主题 {{theme}} 的深色中 {{text}} 和 {{background}} 的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            background = background,
                            ratio = ratio,
                            needs = needs
                        ),
                        (false, false) => tr!(
                            "主题 {{theme}} 的浅色中 {{text}} 和 {{background}} 的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            background = background,
                            ratio = ratio,
                            needs = needs
                        ),
                    });
                }
            }
        }
        Ok(())
    }
}

impl ThemeStyle {
    fn check(&self, theme: &str, base: Theme) -> Result<(), String> {
        if let Some(r) = &self.radius {
            for (name, value, most) in [("card", r.card, 28), ("control", r.control, 20), ("dialog", r.dialog, 32)] {
                if value.is_some_and(|v| v > most) {
                    return Err(tr!("主题 {{theme}} 的 radius.{{name}} 应为 0 到 {{most}}", theme = theme, name = name, most = most));
                }
            }
        }
        if self.edge.is_some() && base == Theme::Glass {
            return Err(tr!("主题 {{theme}} 基于玻璃，卡片是玻璃，不能设置 edge", theme = theme));
        }
        if let Some(t) = &self.title {
            if t.weight.is_some_and(|w| !hundreds(w, 400)) {
                return Err(tr!("主题 {{theme}} 的 title.weight 应为 400 到 900 的整百", theme = theme));
            }
            if t.tracking.is_some_and(|t| !(-4..=12).contains(&t)) {
                return Err(tr!("主题 {{theme}} 的 title.tracking 应为 -4 到 12", theme = theme));
            }
        }
        Ok(())
    }
}

/// Whether `w` is a weight from `least` to 900, in hundreds.
fn hundreds(w: u16, least: u16) -> bool {
    (least..=900).contains(&w) && w.is_multiple_of(100)
}

/// Whether `value` names 1 to 5 fonts, apart by commas: names only, which NextTodo puts before its own.
fn font(value: &str) -> bool {
    let names: Vec<&str> = value.split(',').map(str::trim).collect();
    names.len() <= 5
        && names
            .iter()
            .all(|n| (1..=64).contains(&n.chars().count()) && n.chars().all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.')))
}

/// The red, green and blue of `#RRGGBB` or `#RGB`.
fn color(value: &str) -> Option<[u8; 3]> {
    let hex = value.strip_prefix('#').filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let hex: String = match hex.len() {
        3 => hex.chars().flat_map(|c| [c, c]).collect(),
        6 => hex.to_owned(),
        _ => return None,
    };
    let [_, r, g, b] = u32::from_str_radix(&hex, 16).ok()?.to_be_bytes();
    Some([r, g, b])
}

/// How light `rgb` is, as WCAG measures it for contrast.
fn luminance(rgb: [u8; 3]) -> f64 {
    let [r, g, b] = rgb.map(|c| {
        let c = f64::from(c) / 255.0;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    });
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// Greens over plain, in Kaiti.
    fn forest() -> Value {
        json!({ "id": "forest", "name": { "zh": "森林" }, "base": "plain",
            "light": {
                "surface": "#F3F8F4", "surface-low": "#EDF3EE", "surface-container": "#E7EEE9", "surface-high": "#E1E9E3",
                "group": "#FFFFFF", "text": "#14201A", "text-variant": "#3F4F46", "outline": "#6F8578", "outline-variant": "#C3D1C8",
                "warn": "#8A5100", "on-warn": "#FFFFFF", "error": "#B3261E", "error-container": "#FFDAD6", "font": "LXGW WenKai, Kaiti SC"
            },
            "dark": {
                "surface": "#14201A", "surface-low": "#18261F", "surface-container": "#1E2E25", "surface-high": "#24362C",
                "group": "#1A2A21", "text": "#E4EFE8", "text-variant": "#A9BDB0", "outline": "#6F8578", "outline-variant": "#2E4237",
                "warn": "#FFB870", "on-warn": "#4A2800", "error": "#FFB4AB", "error-container": "#93000A", "font": "LXGW WenKai, Kaiti SC"
            }
        })
    }

    fn checked(t: Value) -> Result<(), String> {
        serde_json::from_value::<PluginTheme>(t).unwrap().check()
    }

    #[test]
    fn takes_colours_and_fonts_readable_in_light_and_dark() {
        assert_eq!(checked(forest()), Ok(()));
        let mut short = forest();
        short["light"]["text"] = json!("#123");
        assert_eq!(checked(short), Ok(()));
        let mut font = forest();
        for scheme in ["light", "dark"] {
            font[scheme].as_object_mut().unwrap().retain(|name, _| name == "font");
        }
        assert_eq!(checked(font), Ok(()));
    }

    #[test]
    fn turns_down_what_it_cannot_tell_readable() {
        let with = |scheme: &str, values: Value| {
            let mut t = forest();
            for (name, value) in values.as_object().unwrap() {
                t[scheme][name] = value.clone();
            }
            checked(t).unwrap_err()
        };
        assert_eq!(
            with("dark", json!({ "text-variant": "#4A5E52" })),
            "主题 forest 的深色中 text-variant 和 surface 的对比度仅为 2.40，须至少为 4.5"
        );
        // Secondary text on a background it is put on, though not the page's.
        let grey = json!({ "text": "#000000", "surface": "#FFFFFF", "surface-low": "#FFFFFF", "surface-container": "#767676", "surface-high": "#767676", "text-variant": "#767676" });
        assert_eq!(with("light", grey), "主题 forest 的浅色中 text-variant 和 surface-container 的对比度仅为 1.00，须至少为 3");
        // Overdue in the error colour, on the page.
        assert_eq!(
            with("light", json!({ "error": "#FFFFFF", "error-container": "#000000" })),
            "主题 forest 的浅色中 error 和 surface 的对比度仅为 1.07，须至少为 3"
        );
        // What is done, written in outline.
        assert_eq!(with("light", json!({ "outline": "#FFFFFF" })), "主题 forest 的浅色中 outline 和 surface 的对比度仅为 1.07，须至少为 3");
        // The month's days, on the accent's container where something was done.
        let black = json!({ "surface": "#000000", "surface-low": "#000000", "surface-container": "#000000", "surface-high": "#000000", "group": "#000000", "text": "#767676", "text-variant": "#767676" });
        assert_eq!(with("dark", black), "主题 forest 的深色中 text 和 primary-container 的对比度仅为 2.05，须至少为 4.5");
        // The accent, made for light backgrounds in light.
        assert_eq!(with("light", forest()["dark"].clone()), "主题 forest 的浅色中 primary 和 surface 的对比度仅为 2.59，须至少为 4.5");
        assert_eq!(with("light", json!({ "radius": "4px" })), "主题 forest 的浅色和深色须设置相同的变量");
        assert_eq!(with("light", json!({ "text": "white" })), "主题 forest 的 text 应为 #RRGGBB 这样的颜色");
        assert_eq!(with("light", json!({ "text": "#+EFE8E" })), "主题 forest 的 text 应为 #RRGGBB 这样的颜色");
        assert_eq!(with("light", json!({ "font": "\"Comic Sans\", serif" })), "主题 forest 的 font 应为以逗号分隔的 1 到 5 个字体名");
        let mut without = forest();
        let mut radius = forest();
        for scheme in ["light", "dark"] {
            without[scheme].as_object_mut().unwrap().remove("group");
            radius[scheme]["radius"] = json!("4px");
        }
        assert_eq!(checked(without).unwrap_err(), "主题 forest 设置了 error，须同时设置 group");
        assert_eq!(checked(radius).unwrap_err(), "主题 forest 的 radius 不是主题可设置的变量");
    }

    #[test]
    fn takes_an_accent_a_background_fonts_and_choices_of_the_look() {
        let mut t = forest();
        for scheme in ["light", "dark"] {
            t[scheme]["accent"] = json!("#2E7D5B");
            t[scheme]["title-font"] = json!("Forest Display");
        }
        t["style"] = json!({ "radius": { "card": 28, "dialog": 0 }, "cards": "flush", "edge": "shadow", "separators": "full",
            "controls": "paper", "title": { "weight": 900, "tracking": -4 }, "icons": "light" });
        t["fonts"] = json!([{ "family": "Forest Display", "file": "fonts/display.woff2", "weight": 700 }, { "family": "Forest Display", "file": "fonts/italic.woff2", "style": "italic" }]);
        t["images"] = json!({ "light": "leaves.jpg", "dark": "night.webp" });
        assert_eq!(checked(t.clone()), Ok(()));
        let t: PluginTheme = serde_json::from_value(t).unwrap();
        let files: Vec<&str> = t.files().map(PackagePath::as_str).collect();
        assert_eq!(files, ["leaves.jpg", "night.webp", "fonts/display.woff2", "fonts/italic.woff2"]);
    }

    #[test]
    fn reads_text_on_the_gradient_and_on_glass_on_what_shows_through() {
        let gradient = |light: [&str; 4]| {
            let mut t = forest();
            for (scheme, corners) in [("light", light), ("dark", ["#14201A"; 4])] {
                for (i, c) in corners.iter().enumerate() {
                    t[scheme][format!("background-{}", i + 1)] = json!(c);
                }
            }
            t
        };
        assert_eq!(checked(gradient(["#F3F8F4", "#E7EEE9", "#EDF3EE", "#FFFFFF"])), Ok(()));
        assert_eq!(
            checked(gradient(["#F3F8F4", "#E7EEE9", "#6F8578", "#FFFFFF"])).unwrap_err(),
            "主题 forest 的浅色中 text 和 background-3 的对比度仅为 4.23，须至少为 4.5"
        );
        let mut alone = gradient(["#F3F8F4"; 4]);
        for scheme in ["light", "dark"] {
            alone[scheme].as_object_mut().unwrap().retain(|name, _| name.starts_with("background-"));
        }
        assert_eq!(checked(alone).unwrap_err(), "主题 forest 设置了渐变背景，须同时设置颜色：文字要在背景上看得清");
        let mut both = gradient(["#F3F8F4"; 4]);
        both["images"] = json!({ "light": "a.png", "dark": "a.png" });
        assert_eq!(checked(both).unwrap_err(), "主题 forest 的渐变背景和背景图只能设置一种");
        // Glass lets the accent's gradient through: forest's dark text-variant is too dark for its lightest.
        let mut glass = forest();
        glass["base"] = json!("glass");
        assert_eq!(
            checked(glass.clone()).unwrap_err(),
            "主题 forest 的深色中 text-variant 在主题色生成的渐变背景上的对比度仅为 4.38，须至少为 4.5"
        );
        glass["dark"]["text-variant"] = json!("#C9D6CD");
        assert_eq!(checked(glass.clone()), Ok(()));
        glass["style"] = json!({ "edge": "line" });
        assert_eq!(checked(glass).unwrap_err(), "主题 forest 基于玻璃，卡片是玻璃，不能设置 edge");
    }

    #[test]
    fn turns_down_choices_out_of_range() {
        let styled = |style: Value| {
            let mut t = forest();
            t["style"] = style;
            checked(t).unwrap_err()
        };
        assert_eq!(styled(json!({ "radius": { "control": 21 } })), "主题 forest 的 radius.control 应为 0 到 20");
        assert_eq!(styled(json!({ "title": { "weight": 350 } })), "主题 forest 的 title.weight 应为 400 到 900 的整百");
        assert_eq!(styled(json!({ "title": { "tracking": 13 } })), "主题 forest 的 title.tracking 应为 -4 到 12");
        let fonts = |fonts: Value| {
            let mut t = forest();
            t["fonts"] = fonts;
            checked(t).unwrap_err()
        };
        let font = |weight: u16| json!({ "family": "A", "file": "a.woff2", "weight": weight });
        assert_eq!(fonts(json!([font(400), font(500), font(600), font(700), font(800)])), "主题 forest 最多带 4 个字体文件");
        assert_eq!(fonts(json!([font(450)])), "主题 forest 的字体 A 的 weight 应为 100 到 900 的整百");
        assert_eq!(fonts(json!([{ "family": "A, B", "file": "a.woff2" }])), "主题 forest 的字体名 A, B 应为一个字体名");
    }

    #[test]
    fn measures_contrast_as_wcag_does() {
        let ratio = |a: &str, b: &str| {
            let (a, b) = (luminance(color(a).unwrap()), luminance(color(b).unwrap()));
            (a.max(b) + 0.05) / (a.min(b) + 0.05)
        };
        assert!((ratio("#000000", "#FFFFFF") - 21.0).abs() < 1e-9);
        assert!((ratio("#777777", "#FFFFFF") - 4.48).abs() < 0.01);
    }
}
