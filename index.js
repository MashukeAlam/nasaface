const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");
const axios = require("axios");

async function downloadImage(imageUrl, destPath, sessionToken) {
    try {
        const response = await axios({
            method: "GET",
            url: imageUrl,
            responseType: "stream",
            headers: {
                Cookie: `_internal_session=${sessionToken}`,
            },
        });

        return new Promise((resolve, reject) => {
            const writer = fs.createWriteStream(destPath);
            response.data.pipe(writer);
            writer.on("finish", resolve);
            writer.on("error", reject);
        });
    } catch (error) {
        console.error(
            `Failed to download image from ${imageUrl}:`,
            error.message,
        );
    }
}

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    const page = await browser.newPage();

    const sessionToken =
        "M1JkL0wvRkRFWjJnTmsybEZOMUxn9ybWtDNG4yTTJyRGUwTTZodGsrak1TbFRGM1oxemt6L09kY0Rtc3ZSNU5icWdlMmhVYWlOU2F1cDdOYVh2SVZJMVdLOUlMOFFTK3htdk9vcVYxQ0YwQVJhTWpOMFZKL1hXK3Z4UTdERUpDWUljUFNSZ0pDOVZCczUxNlNoRGZuQUQ3TUYyNlF6UmJLdzBhT29sNUI5TzdraHVjZEF3SFBYaEkyY0JkdTlmVzQ5NGtNTFliTVZyclpJeFFKR1A0U014aS9UbDkrSnE2WlEyQUQ0UmVXZlRtYjFvQnRCOS9MeldYVG1zZHVnaDFWK1gxVUZOQ2VQTWd4S1E9PS0tcDRXK2JWU2dLb3NvUzlVcDB5Slovdz09--8a98a4b13d99d44239359c1e2906ee485b3cfcd6";
    const baseUrl = "https://timetracker.nascenia.com";

    await page.setCookie({
        name: "_internal_session",
        value: sessionToken,
        domain: "timetracker.nascenia.com",
        path: "/",
        httpOnly: true,
        secure: true,
    });

    const downloadDir = path.join(__dirname, "downloads");
    if (!fs.existsSync(downloadDir)) {
        fs.mkdirSync(downloadDir);
    }

    const allAttendanceLinks = [];
    let currentPage = 1;
    const maxPages = 350; // Hard limit restriction
    let keepScraping = true;

    try {
        console.log(
            `Starting index page scrape (Max limit: ${maxPages} pages)...`,
        );
        while (keepScraping && currentPage <= maxPages) {
            const targetUrl = `${baseUrl}/face_verification_report?page=${currentPage}`;
            console.log(`Scanning list page ${currentPage}/${maxPages}...`);

            await page.goto(targetUrl, { waitUntil: "networkidle2" });

            const linksOnPage = await page.evaluate(() => {
                const links = [];
                const anchors = document.querySelectorAll("a");
                const targetPattern =
                    /^https:\/\/timetracker\.nascenia\.com\/attendances\/\d+/;

                anchors.forEach((anchor) => {
                    if (targetPattern.test(anchor.href)) {
                        links.push(anchor.href);
                    }
                });
                return [...new Set(links)];
            });

            if (linksOnPage.length > 0) {
                allAttendanceLinks.push(...linksOnPage);
                currentPage++;
            } else {
                console.log("No more links found. Ending discovery phase.");
                keepScraping = false;
            }
        }

        const uniqueAttendanceLinks = [...new Set(allAttendanceLinks)];
        console.log(
            `\nDiscovery finished. Total unique attendance links to visit: ${uniqueAttendanceLinks.length}\n`,
        );

        for (let i = 0; i < uniqueAttendanceLinks.length; i++) {
            const targetLink = uniqueAttendanceLinks[i];
            console.log(
                `[${i + 1}/${uniqueAttendanceLinks.length}] Navigating to: ${targetLink}`,
            );

            await page.goto(targetLink, { waitUntil: "networkidle2" });

            const reportData = await page.evaluate(() => {
                const headerEl = document.querySelector(
                    ".col-sm-12 .page-header",
                );
                if (!headerEl) return null;

                let name = headerEl.innerText
                    .replace("Daily time tracker of", "")
                    .trim();
                const compactName = name.replace(/\s+/g, "");

                const dateEl = document.querySelector(
                    ".panel-heading.clearfix .pull-left b",
                );
                const rawDate = dateEl
                    ? dateEl.innerText.trim()
                    : "UnknownDate";
                const safeDate = rawDate.replace(/[^a-zA-Z0-9]/g, "_");

                const firstRow = document.querySelector(
                    ".table-bordered.table-hover tbody tr",
                );
                let checkinImgSrc = null;
                let checkoutImgSrc = null;

                if (firstRow) {
                    const cells = firstRow.querySelectorAll("td");
                    if (cells.length >= 6) {
                        const checkinImg = cells[2].querySelector("img");
                        const checkoutImg = cells[5].querySelector("img");

                        if (checkinImg)
                            checkinImgSrc = checkinImg.getAttribute("src");
                        if (checkoutImg)
                            checkoutImgSrc = checkoutImg.getAttribute("src");
                    }
                }

                return {
                    compactName,
                    safeDate,
                    checkinImgSrc,
                    checkoutImgSrc,
                };
            });

            if (!reportData) {
                console.log(`   └─ Structure missing or page error. Skipping.`);
                continue;
            }

            const { compactName, safeDate, checkinImgSrc, checkoutImgSrc } =
                reportData;

            if (!checkoutImgSrc && checkinImgSrc) {
                const fullImageUrl = checkinImgSrc.startsWith("http")
                    ? checkinImgSrc
                    : `${baseUrl}${checkinImgSrc}`;
                const fileName = `${compactName}-${safeDate}-checkin${path.extname(checkinImgSrc) || ".jpg"}`;
                const destPath = path.join(downloadDir, fileName);

                console.log(
                    `   └─ Checkout image missing. Downloading checkin -> ${fileName}`,
                );
                await downloadImage(fullImageUrl, destPath, sessionToken);
            } else if (checkoutImgSrc) {
                // condition: Checkout image is present -> download checkout image
                const fullImageUrl = checkoutImgSrc.startsWith("http")
                    ? checkoutImgSrc
                    : `${baseUrl}${checkoutImgSrc}`;
                const fileName = `${compactName}-${safeDate}-checkout${path.extname(checkoutImgSrc) || ".jpg"}`;
                const destPath = path.join(downloadDir, fileName);

                console.log(
                    `   └─ Checkout image found. Downloading checkout -> ${fileName}`,
                );
                await downloadImage(fullImageUrl, destPath, sessionToken);
            } else {
                console.log(
                    `   └─ Neither checkin nor checkout image assets found on this page.`,
                );
            }
        }

        console.log(
            '\nAll operations completed successfully! Check the "downloads" folder.',
        );
    } catch (error) {
        console.error("Fatal execution error running the batch job:", error);
    } finally {
        await browser.close();
    }
})();
