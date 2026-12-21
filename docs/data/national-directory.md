# National directory sources

The 50 incorporated places use the [Census July 2025 ranking](https://www2.census.gov/programs-surveys/popest/tables/2020-2025/cities/totals/SUB-IP-EST2025-ANNRNK.xlsx). Nashville and Louisville use the Census balance areas. Centers are browsing anchors. Rank never controls visibility or IDs.

The directory retains the original Seattle launch rooms and loads the Seattle OSM catalog in the client when the server catalog is unavailable. Portland and San Francisco keep their curated launch rooms. Every other city keeps its original stable IDs and adds named nightlife POIs from OpenStreetMap Overpass (bars, pubs, nightclubs, dance halls, karaoke rooms, music venues, breweries, and restaurants or cafes tagged as bars). Dance schools, fitness studios, and teaching rooms stay in the ID catalog when already imported, and Tonight hides them. Hours are copied only from parseable OSM `opening_hours`. No listing constitutes a verified opening, event, crowd, or door status. Review for closures, relocations, and duplicate businesses before local promotion. Venue IDs are stable. Keep existing IDs on refresh. Rebuild with `npm run national-osm:build`. Refresh the thinner Overpass dumps with `npm run national-osm:refresh-sparse`. Fill remaining streets and hours with `npm run national-osm:enrich`.

## Additional location references

- https://en.wikipedia.org/wiki/Majestic_Theatre_%28San_Antonio%29
- https://en.wikipedia.org/wiki/Tobin_Center_for_the_Performing_Arts
- https://en.wikipedia.org/wiki/Aztec_Theatre_%28San_Antonio%29
- https://en.wikipedia.org/wiki/Bass_Performance_Hall
- https://en.wikipedia.org/wiki/Billy_Bob%27s_Texas
- https://en.wikipedia.org/wiki/Dickies_Arena
- https://en.wikipedia.org/wiki/Florida_Theatre
- https://en.wikipedia.org/wiki/Daily%27s_Place
- https://en.wikipedia.org/wiki/Ritz_Theatre_%28Jacksonville%29
- https://en.wikipedia.org/wiki/San_Jose_Civic
- https://en.wikipedia.org/wiki/California_Theatre_%28San_Jose%29
- https://en.wikipedia.org/wiki/San_Jose_Center_for_the_Performing_Arts
- https://en.wikipedia.org/wiki/Murat_Shrine
- https://en.wikipedia.org/wiki/Hilbert_Circle_Theatre
- https://en.wikipedia.org/wiki/Gainbridge_Fieldhouse
- https://en.wikipedia.org/wiki/Civic_Center_Music_Hall
- https://en.wikipedia.org/wiki/Paycom_Center
- https://en.wikipedia.org/wiki/Plaza_Theatre_%28El_Paso%29
- https://en.wikipedia.org/wiki/Abraham_Chavez_Theatre
- https://en.wikipedia.org/wiki/Don_Haskins_Center
- https://en.wikipedia.org/wiki/El_Paso_County_Coliseum
- https://en.wikipedia.org/wiki/KFC_Yum%21_Center
- https://en.wikipedia.org/wiki/FedExForum
- https://en.wikipedia.org/wiki/Hippodrome_Theatre_%28Baltimore%29
- https://en.wikipedia.org/wiki/Popejoy_Hall
- https://en.wikipedia.org/wiki/Save_Mart_Center
- https://en.wikipedia.org/wiki/Tower_Theatre_%28Fresno,_California%29
- https://en.wikipedia.org/wiki/Centennial_Hall_%28Tucson,_Arizona%29
- https://en.wikipedia.org/wiki/Golden_1_Center
- https://en.wikipedia.org/wiki/Sacramento_Memorial_Auditorium
- https://en.wikipedia.org/wiki/Hohokam_Stadium
- https://en.wikipedia.org/wiki/Red_Hat_Amphitheater
- https://en.wikipedia.org/wiki/Lenovo_Center
- https://en.wikipedia.org/wiki/Broadmoor_World_Arena
- https://en.wikipedia.org/wiki/Orpheum_Theater_%28Omaha%29
- https://en.wikipedia.org/wiki/Holland_Performing_Arts_Center
- https://en.wikipedia.org/wiki/Veterans_United_Home_Loans_Amphitheater
- https://en.wikipedia.org/wiki/Virginia_Aquarium
- https://en.wikipedia.org/wiki/Aquarium_of_the_Pacific
- https://en.wikipedia.org/wiki/Fox_Oakland_Theatre
- https://en.wikipedia.org/wiki/Paramount_Theatre_%28Oakland,_California%29
- https://en.wikipedia.org/wiki/Oakland_Arena
- https://en.wikipedia.org/wiki/Fox_Theater_%28Bakersfield,_California%29
- https://en.wikipedia.org/wiki/Kern_County_Museum
- https://en.wikipedia.org/wiki/Cain%27s_Ballroom
- https://en.wikipedia.org/wiki/BOK_Center
- https://en.wikipedia.org/wiki/Aurora_Fox_Arts_Center
