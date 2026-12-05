"""Upload the App Store screenshots in mobile/store/screenshots/<locale>/ to the
App Store Connect version that is being prepared (default 1.0), replacing what
is there. Run by .github/workflows/app-store-screenshots.yml.

File names say which device set they belong to: *_iphone69_* -> 6.9" iPhone,
*_ipadPro13_* -> 13" iPad. They upload in name order.

Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_FILE (path to the .p8), BUNDLE_ID,
APP_VERSION.
"""
import glob
import hashlib
import os
import sys
import time

import jwt
import requests

API = "https://api.appstoreconnect.apple.com/v1"
SETS = {"iphone69": "APP_IPHONE_67", "ipadPro13": "APP_IPAD_PRO_3GEN_129"}


def token():
    with open(os.environ["ASC_KEY_FILE"]) as f:
        key = f.read()
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 1000, "aud": "appstoreconnect-v1"},
        key,
        algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"},
    )


S = requests.Session()


def call(method, path, **kw):
    S.headers["Authorization"] = "Bearer " + token()
    r = S.request(method, path if path.startswith("http") else API + path, timeout=120, **kw)
    if r.status_code >= 400:
        sys.exit(f"{method} {path} -> {r.status_code}\n{r.text[:2000]}")
    return r.json() if r.text else {}


def main():
    bundle = os.environ.get("BUNDLE_ID", "com.stashbox.radio")
    version = os.environ.get("APP_VERSION", "1.0")
    root = os.path.join(os.path.dirname(__file__), "screenshots")

    app = call("GET", "/apps", params={"filter[bundleId]": bundle})["data"][0]
    versions = call("GET", f"/apps/{app['id']}/appStoreVersions",
                    params={"filter[platform]": "IOS", "filter[versionString]": version})["data"]
    if not versions:
        sys.exit(f"No iOS version {version} found for {bundle}.")
    v = versions[0]
    print(f"App {app['id']}, version {version} ({v['attributes'].get('appStoreState')})")
    locs = call("GET", f"/appStoreVersions/{v['id']}/appStoreVersionLocalizations")["data"]

    for locale_dir in sorted(glob.glob(os.path.join(root, "*"))):
        locale = os.path.basename(locale_dir)
        loc = next((l for l in locs if l["attributes"]["locale"] == locale), None)
        if not loc:
            print(f"Skipping {locale}: no such localization on the version.")
            continue
        sets = call("GET", f"/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets")["data"]
        for tag, display in SETS.items():
            files = sorted(f for f in glob.glob(os.path.join(locale_dir, f"*_{tag}_*")) if f.lower().endswith((".png", ".jpg", ".jpeg")))
            if not files:
                continue
            s = next((x for x in sets if x["attributes"]["screenshotDisplayType"] == display), None)
            if s:
                for old in call("GET", f"/appScreenshotSets/{s['id']}/appScreenshots")["data"]:
                    call("DELETE", f"/appScreenshots/{old['id']}")
                    print(f"  removed old {display} screenshot {old['id']}")
            else:
                s = call("POST", "/appScreenshotSets", json={"data": {
                    "type": "appScreenshotSets",
                    "attributes": {"screenshotDisplayType": display},
                    "relationships": {"appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": loc["id"]}}},
                }})["data"]
            for path in files:
                data = open(path, "rb").read()
                shot = call("POST", "/appScreenshots", json={"data": {
                    "type": "appScreenshots",
                    "attributes": {"fileName": os.path.basename(path), "fileSize": len(data)},
                    "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": s["id"]}}},
                }})["data"]
                for op in shot["attributes"]["uploadOperations"]:
                    chunk = data[op["offset"]:op["offset"] + op["length"]]
                    headers = {h["name"]: h["value"] for h in op.get("requestHeaders", [])}
                    r = requests.request(op["method"], op["url"], data=chunk, headers=headers, timeout=300)
                    if r.status_code >= 400:
                        sys.exit(f"Upload of {path} failed: {r.status_code} {r.text[:500]}")
                call("PATCH", f"/appScreenshots/{shot['id']}", json={"data": {
                    "type": "appScreenshots", "id": shot["id"],
                    "attributes": {"uploaded": True, "sourceFileChecksum": hashlib.md5(data).hexdigest()},
                }})
                print(f"  {locale} {display}: uploaded {os.path.basename(path)}")
    print("Done. Apple processes screenshots for a minute or two before they show.")


if __name__ == "__main__":
    main()
