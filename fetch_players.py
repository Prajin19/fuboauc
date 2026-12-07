
import pandas as pd
import requests
import time
import re
import random
from difflib import SequenceMatcher

INPUT_FILE = "player-photos.csv"
OUTPUT_FILE = "players_with_images.csv"

PLAYER_COLUMN = None

IMAGE_COLUMN = "wikipedia_image_url"
WIKI_COLUMN = "wikipedia_page_url"
STATUS_COLUMN = "image_status"

API_URL = "https://en.wikipedia.org/w/api.php"

session = requests.Session()

session.headers.update({
    "User-Agent": "FootballAuctionImageCollector/2.0 (personal project)"
})


def normalize(text):
    return re.sub(r"[^a-z0-9]", "", str(text).lower())


def find_player_image(player_name):

    if pd.isna(player_name) or not str(player_name).strip():
        return None, None, "EMPTY_NAME"

    params = {
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrsearch": str(player_name).strip(),
        "gsrnamespace": 0,
        "gsrlimit": 10,
        "prop": "pageimages|info",
        "piprop": "original",
        "inprop": "url"
    }

    # Retry failed API requests
    for attempt in range(6):

        try:
            response = session.get(
                API_URL,
                params=params,
                timeout=30
            )

            if response.status_code == 429:

                retry_after = response.headers.get("Retry-After")

                if retry_after and retry_after.isdigit():
                    wait_time = int(retry_after)
                else:
                    wait_time = min(15 * (2 ** attempt), 180)

                print(f"Rate limited. Waiting {wait_time}s...")
                time.sleep(wait_time + random.uniform(1, 4))
                continue

            response.raise_for_status()

            data = response.json()
            pages = data.get("query", {}).get("pages", {})

            if not pages:
                return None, None, "NO_ARTICLE"

            target = normalize(player_name)
            candidates = []

            for page in pages.values():

                title = page.get("title", "")
                image = page.get("original", {}).get("source")

                if not image:
                    continue

                similarity = SequenceMatcher(
                    None,
                    target,
                    normalize(title)
                ).ratio()

                candidates.append({
                    "title": title,
                    "image": image,
                    "url": page.get("fullurl"),
                    "score": similarity
                })

            if not candidates:
                return None, None, "NO_IMAGE"

            candidates.sort(
                key=lambda x: x["score"],
                reverse=True
            )

            best = candidates[0]

            if best["score"] < 0.65:
                return None, None, "LOW_MATCH"

            return best["image"], best["url"], "FOUND"

        except requests.RequestException as error:

            print(f"Request error: {error}")

            if attempt < 5:
                wait_time = min(10 * (2 ** attempt), 180)
                time.sleep(wait_time)

        except ValueError as error:

            print(f"Invalid API response: {error}")
            return None, None, "API_ERROR"

    return None, None, "API_ERROR"


def main():

    global PLAYER_COLUMN

    df = pd.read_csv(INPUT_FILE)

    possible_columns = [
        "Player Name",
        "player_name",
        "Player",
        "player",
        "Name",
        "name"
    ]

    if PLAYER_COLUMN is None:
        for column in possible_columns:
            if column in df.columns:
                PLAYER_COLUMN = column
                break

    if PLAYER_COLUMN not in df.columns:
        raise ValueError(
            f"Player column not found: {list(df.columns)}"
        )

    for col in [IMAGE_COLUMN, WIKI_COLUMN, STATUS_COLUMN]:
        if col not in df.columns:
            df[col] = ""

    total = len(df)

    print(f"\nProcessing {total} players...\n")

    for index, row in df.iterrows():

        player = row[PLAYER_COLUMN]

        existing = str(row[IMAGE_COLUMN]).strip()
        status = str(row[STATUS_COLUMN]).strip()

        # Skip successful records only
        if existing and existing.lower() != "nan":
            print(f"[SKIP] {player}")
            continue

        print(f"[SEARCHING] {player}")

        image_url, wiki_url, result = find_player_image(player)

        df.at[index, STATUS_COLUMN] = result

        if result == "FOUND":

            df.at[index, IMAGE_COLUMN] = image_url
            df.at[index, WIKI_COLUMN] = wiki_url or ""

            print(f"[FOUND] {player}")

        else:

            print(f"[{result}] {player}")

        # Save after every player
        df.to_csv(OUTPUT_FILE, index=False)

        # Avoid overwhelming Wikipedia
        time.sleep(random.uniform(2, 4))

    found = (df[STATUS_COLUMN] == "FOUND").sum()
    errors = (df[STATUS_COLUMN] == "API_ERROR").sum()
    missing = total - found - errors

    print("\n========== SUMMARY ==========")
    print(f"Total players: {total}")
    print(f"Images found: {found}")
    print(f"API errors: {errors}")
    print(f"Other missing results: {missing}")
    print(f"Output: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
