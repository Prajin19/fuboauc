
import time
import requests
import pandas as pd
from difflib import SequenceMatcher

INPUT_FILE = "players_with_images.csv"
OUTPUT_FILE = "players_audited.csv"

API = "https://en.wikipedia.org/w/api.php"

# Explicit article titles for players that need disambiguation.
PAGE_OVERRIDES = {
    "Ali Dia": "Ali Dia",
    "Ashley Westwood": "Ashley Westwood (footballer)",
    "Claudio Echeverri": "Claudio Echeverri",
    "Ederson": "Ederson (footballer, born 1993)",
    "Geovany Quenda": "Geovany Quenda",
    "Jamie Bynoe-Gittens": "Jamie Bynoe-Gittens",
    "Jed Steer": "Jed Steer",
    "Luis Suárez": "Luis Suárez (footballer, born 1987)",
    "Massimo Taibi": "Massimo Taibi",
    "Ronaldo Nazário": "Ronaldo (Brazilian footballer)",
    "Samu Omorodion": "Samu Aghehowa",
    "Savinho": "Savinho",
    "Simon Cox": "Simon Cox (footballer)",

    # Known incorrect article matches in the existing CSV
    "António Silva": "António Silva (footballer)",
    "Jack Stephens": "Jack Stephens (footballer)",
    "Joel Ward": "Joel Ward (footballer)",
    "Paul Gallagher": "Paul Gallagher (footballer)",
    "Chris Wood": "Chris Wood (footballer)",
    "Marcelo": "Marcelo (footballer, born 1988)",
    "Matt Smith": "Matt Smith (footballer)",
}

# These existing rows need to be checked again.
RECHECK_NAMES = set(PAGE_OVERRIDES.keys())

FOOTBALL_TERMS = [
    "footballer", "football club", "association football",
    "football team", "goalkeeper", "midfielder", "striker",
    "defender", "premier league", "national football team"
]

session = requests.Session()
session.headers.update({
    "User-Agent": "FootballAuctionImageAudit/1.0 (educational project)"
})


def normalize(value):
    return str(value).strip().casefold()


def fetch_article(title):
    """Fetch an exact Wikipedia article and its original image."""
    params = {
        "action": "query",
        "format": "json",
        "redirects": 1,
        "titles": title,
        "prop": "pageimages|extracts|info",
        "piprop": "original",
        "exintro": 1,
        "explaintext": 1,
        "inprop": "url"
    }

    response = session.get(API, params=params, timeout=20)
    response.raise_for_status()

    pages = response.json()["query"]["pages"]
    page = next(iter(pages.values()))

    if "missing" in page:
        return None

    return page


def is_football_article(page):
    extract = normalize(page.get("extract", ""))

    return any(term in extract for term in FOOTBALL_TERMS)


def process_player(name):
    title = PAGE_OVERRIDES.get(name, name)

    # Try the specified article title first.
    try:
        page = fetch_article(title)

        if page and page.get("original"):
            if is_football_article(page):
                return {
                    "image": page["original"]["source"],
                    "page": page["fullurl"],
                    "status": "FOUND_REVIEWED"
                }

        # Search Wikipedia if the exact title did not work.
        params = {
            "action": "query",
            "format": "json",
            "list": "search",
            "srsearch": f'"{name}" footballer',
            "srlimit": 5
        }

        response = session.get(API, params=params, timeout=20)
        response.raise_for_status()

        results = response.json()["query"]["search"]

        for result in results:
            candidate = fetch_article(result["title"])

            if not candidate or not candidate.get("original"):
                continue

            similarity = SequenceMatcher(
                None,
                normalize(name),
                normalize(candidate["title"])
            ).ratio()

            if similarity >= 0.65 and is_football_article(candidate):
                return {
                    "image": candidate["original"]["source"],
                    "page": candidate["fullurl"],
                    "status": "FOUND_REVIEWED"
                }

        return {"image": "", "page": "", "status": "REVIEW_REQUIRED"}

    except requests.RequestException as error:
        print(f"Request error for {name}: {error}")
        return {"image": "", "page": "", "status": "API_ERROR"}


def main():
    df = pd.read_csv(INPUT_FILE).fillna("")

    required = {"name", "wikipedia_image_url",
                "wikipedia_page_url", "image_status"}

    if not required.issubset(df.columns):
        raise ValueError(f"Missing CSV columns: {required - set(df.columns)}")

    if "previous_wikipedia_image_url" not in df.columns:
        df["previous_wikipedia_image_url"] = ""

    for index, row in df.iterrows():
        name = str(row["name"]).strip()
        current_image = str(row["wikipedia_image_url"]).strip()

        needs_retry = not current_image
        needs_audit = name in RECHECK_NAMES

        if not needs_retry and not needs_audit:
            continue

        print(f"Checking: {name}")

        # Keep a copy of an existing URL before rechecking it.
        if current_image and needs_audit:
            df.at[index, "previous_wikipedia_image_url"] = current_image

        result = process_player(name)

        if result["status"] == "FOUND_REVIEWED":
            df.at[index, "wikipedia_image_url"] = result["image"]
            df.at[index, "wikipedia_page_url"] = result["page"]
            df.at[index, "image_status"] = "FOUND_REVIEWED"
            print(f"  Image found: {name}")
        else:
            # Do not keep a potentially incorrect image.
            df.at[index, "wikipedia_image_url"] = ""
            df.at[index, "wikipedia_page_url"] = ""
            df.at[index, "image_status"] = result["status"]
            print(f"  Needs manual review: {name}")

        # Save progress after every player.
        df.to_csv(OUTPUT_FILE, index=False)
        time.sleep(2)

    print("\nAudit complete!")
    print(df["image_status"].value_counts())
    print(f"\nSaved to: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
