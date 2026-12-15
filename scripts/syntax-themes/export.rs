use std::path::Path;
use serde_json::{Map, Value, json};
use syntect::highlighting::{Color, FontStyle, Theme, ThemeSet};
use two_face::theme::{self, LazyThemeSet};

fn color(c: Option<Color>) -> Option<String> {
    c.and_then(|c| match c.a {
        1 => None,
        0 => {
            let ansi = ["000000","aa0000","00aa00","aa5500","0000aa","aa00aa","00aaaa","aaaaaa",
                        "555555","ff5555","55ff55","ffff55","5555ff","ff55ff","55ffff","ffffff"];
            Some(if let Some(v) = ansi.get(c.r as usize) { format!("#{v}") }
            else if c.r >= 232 { let n = 8 + (c.r - 232)*10; format!("#{n:02x}{n:02x}{n:02x}") }
            else { let i=c.r-16; let [r,g,b] = [i/36,(i/6)%6,i%6].map(|x| if x==0 {0} else {55+x*40});
                   format!("#{r:02x}{g:02x}{b:02x}") })
        }
        _ => Some(format!("#{:02x}{:02x}{:02x}", c.r, c.g, c.b))
    })
}
fn palette(theme: &Theme) -> Value {
    let settings: Vec<_> = theme.scopes.iter().filter_map(|item| {
        let mut style=Map::new();
        if let Some(fg)=color(item.style.foreground) { style.insert("foreground".to_owned(), json!(fg)); }
        if let Some(fs)=item.style.font_style {
            let mut font=vec![];
            if fs.contains(FontStyle::BOLD) {font.push("bold");}
            if fs.contains(FontStyle::ITALIC) {font.push("italic");}
            if fs.contains(FontStyle::UNDERLINE) {font.push("underline");}
            style.insert("fontStyle".to_owned(), json!(font.join(" ")));
        }
        // ScopeSelectors implements Serialize as the structured Syntect selector,
        // so reconstruct the TextMate string from scope stacks.
        let scope=item.scope.selectors.iter().map(|sel| {
            let mut s=sel.path.as_slice().iter().map(|scope|scope.build_string()).collect::<Vec<_>>().join(" ");
            for ex in &sel.excludes { s.push_str(" - "); s.push_str(&ex.as_slice().iter().map(|scope|scope.build_string()).collect::<Vec<_>>().join(" ")); }
            s
        }).collect::<Vec<_>>().join(", ");
        (!scope.is_empty() && !style.is_empty()).then(|| json!({"scope":scope,"settings":style}))
    }).collect();
    json!({"fg":color(theme.settings.foreground),"bg":color(theme.settings.background),"settings":settings})
}
fn main() {
    let bundled: LazyThemeSet = theme::extra().into();
    let mut map = Map::new();
    for name in bundled.theme_names() {
        let id = name.to_ascii_lowercase().replace([' ','.'], "-").replace(['(',')'],"");
        let id = match id.as_str() {
            "darkneon" => "dark-neon", "inspiredgithub" => "inspired-github",
            "onehalfdark" => "one-half-dark", "onehalflight" => "one-half-light",
            "sublimesnazzy" => "sublime-snazzy", "twodark" => "two-dark", _ => &id,
        };
        map.insert(id.to_owned(),palette(bundled.get(name).unwrap()));
    }
    for name in ["ada","babbage","curie","cushman","dali","davinci"] {
        let theme=ThemeSet::get_theme(Path::new("codex").join(format!("{name}.tmTheme"))).unwrap();
        map.insert(name.to_owned(),palette(&theme));
    }
    println!("{}", serde_json::to_string(&map).unwrap());
}
