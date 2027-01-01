-- Soft-delete 45 foreign venues (21 Windsor/ON in Detroit, 24 Ciudad Juarez/MX in El Paso)
-- and 337 losing cross-city duplicate venue UUIDs while keeping winning canonical UUIDs active.
-- Uses venues.deleted_at soft-delete (never hard DELETE) so child tables referencing venues(id)
-- with ON DELETE CASCADE (pulses, check_ins, venue_claims, etc.) are never cascaded.

-- 1. Soft-delete 45 foreign venue UUIDs (21 Detroit/Canada + 24 El Paso/Mexico)
UPDATE public.venues
SET deleted_at = COALESCE(deleted_at, TIMEZONE('utc'::text, NOW()))
WHERE deleted_at IS NULL
  AND id IN (
    'f5e0c2bb-0d76-5dec-b551-05b803fb65b3'::uuid, -- detroit: Wineology
    'f5e0c2bb-19d4-52f9-81bb-36c15de3ba34'::uuid, -- detroit: Phog Heads
    'f5e0c2bb-2184-5508-b971-4b1731b7a1dc'::uuid, -- detroit: Dominion House Tavern
    'f5e0c2bb-383e-5983-a2d3-3bd2213df387'::uuid, -- detroit: The Windsor Beer Exchange
    'f5e0c2bb-3d05-5443-aaea-6abae0185e29'::uuid, -- detroit: Hustle 507
    'f5e0c2bb-3d90-568b-b528-98d13500df82'::uuid, -- detroit: Walkerville Brewery
    'f5e0c2bb-438d-54d2-bc0a-cf5d6aa0d4d3'::uuid, -- detroit: Rockhead Pub
    'f5e0c2bb-4c9c-5b62-bd82-1599ae862176'::uuid, -- detroit: House of Pong
    'f5e0c2bb-4dbd-51b4-8b18-ecfeefa07bc5'::uuid, -- detroit: Parks & Rec Gastropub & Sports Bar
    'f5e0c2bb-4dbd-5b71-87a3-0b3873def6a6'::uuid, -- detroit: Erie Street GastroPub
    'f5e0c2bb-5c93-5913-b67f-ff62ae4058ee'::uuid, -- detroit: Blanche Hookah Bar & Night Club
    'f5e0c2bb-92fd-5bab-b794-1ea61f4a4e5d'::uuid, -- detroit: Treehouse
    'f5e0c2bb-9731-53a3-88ab-b10e077c0aad'::uuid, -- detroit: The Bull & Barrel
    'f5e0c2bb-a037-5fef-bd12-3e64426c29a8'::uuid, -- detroit: Brews & Cues
    'f5e0c2bb-a065-5f72-a291-e864a2bad525'::uuid, -- detroit: Thompson House Restaurant & Pub
    'f5e0c2bb-a28d-5500-b121-cbf02b60851e'::uuid, -- detroit: Maiden Lane Wine & Spirits
    'f5e0c2bb-a737-5fce-982c-0afaabf8609d'::uuid, -- detroit: Cookie Bar
    'f5e0c2bb-bad3-51e7-85ea-8dbc19fb173d'::uuid, -- detroit: Charley's
    'f5e0c2bb-c27e-5f8d-98d2-ae2352aec589'::uuid, -- detroit: Benders Bar and Grill
    'f5e0c2bb-c70e-5d58-8679-40307d571224'::uuid, -- detroit: Ekō
    'f5e0c2bb-f62f-5d5b-bec3-9ad7e952a41c'::uuid, -- detroit: Bourbon Tap & Grill
    'f5cf4973-0549-515e-a738-3f1447157b45'::uuid, -- el-paso: Calaveras y Diablitos
    'f5cf4973-07b2-5e7c-9c75-a3005492bafe'::uuid, -- el-paso: La Bodeguita
    'f5cf4973-156e-5624-97b4-cbe4fd4b8c14'::uuid, -- el-paso: Beer Box
    'f5cf4973-1a44-5e0a-96b1-c6f715616d6a'::uuid, -- el-paso: Silver Fox
    'f5cf4973-282b-591a-aa40-5840be52c5c3'::uuid, -- el-paso: Pockets
    'f5cf4973-285d-5a9d-857e-8d749df88cdc'::uuid, -- el-paso: Eugenio
    'f5cf4973-2a95-5911-b35f-64482c18e186'::uuid, -- el-paso: World Famous Kentucky Bar and Grill
    'f5cf4973-2dad-565a-a0f4-0886d9ba16c7'::uuid, -- el-paso: Pockets La Cuesta
    'f5cf4973-52df-5864-a280-559846e5329b'::uuid, -- el-paso: Hardpop
    'f5cf4973-57fb-5d92-819b-142b475179af'::uuid, -- el-paso: El Sinaloénse
    'f5cf4973-70bf-5e50-a55c-ff6f4f657383'::uuid, -- el-paso: París
    'f5cf4973-757e-56d8-b4e1-5312c3c01f60'::uuid, -- el-paso: Blessing House
    'f5cf4973-92c7-5065-aea6-58e7c6aac6db'::uuid, -- el-paso: Artística
    'f5cf4973-9de5-5212-8709-7c9a76cf719c'::uuid, -- el-paso: Dancer's studio
    'f5cf4973-ba2f-54eb-aebb-58d3569ce852'::uuid, -- el-paso: Cervecería Roma
    'f5cf4973-ba4b-5251-b7ca-aa1dea205f6b'::uuid, -- el-paso: Bajari
    'f5cf4973-c78d-5b1f-a49a-812940d8c1e0'::uuid, -- el-paso: San Martín
    'f5cf4973-cb0b-5358-8c52-8b22b106bbcf'::uuid, -- el-paso: Yankees
    'f5cf4973-e0b8-50c9-92d0-85e5104db839'::uuid, -- el-paso: Las Chorreadas
    'f5cf4973-e6e4-5e81-923d-fe64e835e742'::uuid, -- el-paso: La Tuna Disco Country
    'f5cf4973-e9ae-5260-8f3f-6e3365af62a1'::uuid, -- el-paso: Cervecería 19
    'f5cf4973-eb64-5704-b839-172dc99d5d97'::uuid, -- el-paso: Don Félix
    'f5cf4973-ec9c-534d-93e6-e6d7d15be337'::uuid, -- el-paso: Border Brewing CO.
    'f5cf4973-f185-5763-a5fb-26bcb13b543a'::uuid -- el-paso: Evolution
  );

-- 2. Soft-delete 337 losing cross-city duplicate venue UUIDs
UPDATE public.venues
SET deleted_at = COALESCE(deleted_at, TIMEZONE('utc'::text, NOW()))
WHERE deleted_at IS NULL
  AND id IN (
    'f52c5360-0062-5432-b0ca-d5b6cae85d0d'::uuid, -- aurora: Atomic Cowboy
    'f52c5360-06be-5d75-8d16-d0f8f1b4adf8'::uuid, -- aurora: Your Mom's House
    'f52c5360-0a01-5c12-a829-9713c2508457'::uuid, -- aurora: Bull & Bush
    'f52c5360-18cc-5134-b156-4bebc97ae0b2'::uuid, -- aurora: Lincoln's Road House
    'f52c5360-1d75-525a-b2d1-ca337008ca4a'::uuid, -- aurora: Vine Street Pub and Brewery
    'f52c5360-307d-56ab-b554-caf09fbaee91'::uuid, -- aurora: Reverence Brewing company
    'f52c5360-30e1-59d9-8890-eb66ee66567d'::uuid, -- aurora: Junction Bar
    'f52c5360-3313-5040-8284-3ac96ad91f34'::uuid, -- aurora: Nob Hill Inn
    'f52c5360-38c3-529d-b0ef-d08c88741c37'::uuid, -- aurora: Lowry Beer Garden
    'f52c5360-391d-5dad-82df-dfc8c2eec5de'::uuid, -- aurora: Double Apple Hookah Lounge
    'f52c5360-3e06-56de-8c1f-3ee9ba89388d'::uuid, -- aurora: The 1up Arcade Bar
    'f52c5360-4421-501b-8a86-519ec41df724'::uuid, -- aurora: Highline Lounge
    'f52c5360-45ef-523a-aad6-3bfd816d5c7d'::uuid, -- aurora: Kentucky Inn
    'f52c5360-4ab3-53b4-9289-2700a44cd15d'::uuid, -- aurora: Great Divide Barrel Bar
    'f52c5360-5066-5277-a833-14399fc8303f'::uuid, -- aurora: 715 Club
    'f52c5360-5239-5d5a-b421-c83c27b5af7d'::uuid, -- aurora: Art Hookah Lounge and Vape
    'f52c5360-545e-57dc-8f48-d9036ec314af'::uuid, -- aurora: PT's Centerfold Show Club
    'f52c5360-5709-5def-a275-f973f04e437c'::uuid, -- aurora: Brandon's Pub
    'f52c5360-590a-5d26-8c91-c9658fe42459'::uuid, -- aurora: Blush & Blu
    'f52c5360-59cf-551d-bef2-403ed166eb54'::uuid, -- aurora: Blue Moon Brewing Company
    'f52c5360-5b11-5c6d-ba05-68bd587597af'::uuid, -- aurora: Vine Street Pub & Brewery
    'f52c5360-5ca1-55b0-87d5-162dce198698'::uuid, -- aurora: The Lowbeam
    'f52c5360-6e3a-572f-948c-87e7545ae916'::uuid, -- aurora: Tracks
    'f52c5360-6ed9-5d71-a145-d4678d901621'::uuid, -- aurora: The Crypt
    'f52c5360-72f9-58b1-9c20-0786c0043178'::uuid, -- aurora: Comrade Brewing Co.
    'f52c5360-741f-5374-af41-2b85dbd6e588'::uuid, -- aurora: CityVet
    'f52c5360-7a89-5702-a8d4-3ac050122b9f'::uuid, -- aurora: Colorado Sake Co
    'f52c5360-8028-51bb-a825-9ee31c47c2c6'::uuid, -- aurora: Sienna Wine Bar
    'f52c5360-8187-5ba6-afb1-0edc43bf76d8'::uuid, -- aurora: Cerebral Brewing
    'f52c5360-8811-51e0-9ffb-0e3885d9257e'::uuid, -- aurora: Bar Nun
    'f52c5360-9123-5256-8012-ae9204b96dd3'::uuid, -- aurora: Big Trouble
    'f52c5360-95ca-5934-984a-fb7bab9d96d2'::uuid, -- aurora: Candlelight Tavern
    'f52c5360-9c3f-53e4-9930-dde46edc9b58'::uuid, -- aurora: Bar Max
    'f52c5360-a15f-5041-8273-b9517bb9d9ac'::uuid, -- aurora: Las Margs Tavern
    'f52c5360-a798-5f0a-898b-41402364ac19'::uuid, -- aurora: Dr. Proctor's Bar
    'f52c5360-a7ff-5d31-bc7c-4b6e7ba07645'::uuid, -- aurora: B&GC
    'f52c5360-aec9-58e8-a994-c1f589605d65'::uuid, -- aurora: Hudson Hill
    'f52c5360-b048-5eea-bf09-81f65e55b70d'::uuid, -- aurora: Bastien's
    'f52c5360-b0f4-5f6d-ae0c-8948e4f29a52'::uuid, -- aurora: Black Shirt Brewing Co and Craft Pizza Kitchen
    'f52c5360-b418-51d5-b1f1-fbdf237ad592'::uuid, -- aurora: Goosetown Tavern
    'f52c5360-bb31-50cc-ba9a-71a8626cd116'::uuid, -- aurora: Embassy Tavern
    'f52c5360-bd0d-5927-8340-22926b27808c'::uuid, -- aurora: Charlie’s Denver
    'f52c5360-be68-50d2-af61-daafba576ee8'::uuid, -- aurora: The Dam Grille
    'f52c5360-beac-5e25-8791-f96630bffeed'::uuid, -- aurora: Cantina @ El Jardin
    'f52c5360-c1c6-545c-a5c3-dcab5ba0ab3b'::uuid, -- aurora: Velvet Banjo
    'f52c5360-dac7-5ecc-82dc-31509ef25d91'::uuid, -- aurora: Left Hand Rino
    'f52c5360-e563-51cb-825d-c4328fee4051'::uuid, -- aurora: ReelWorks Denver
    'f52c5360-e5a2-5fa1-99ba-99fe2b3fb4e7'::uuid, -- aurora: Beaver Dam Bar & Grill
    'f52c5360-e73c-57d2-b9bb-7731063815b0'::uuid, -- aurora: Hazel
    'f52c5360-ec7d-5221-93c1-f0180561fa88'::uuid, -- aurora: 12 Spirits Tavern
    'f52c5360-f61d-5996-999a-75ef1bd65589'::uuid, -- aurora: 4 Noses Brewing Park Hill
    'f52c5360-febf-51c9-8a60-1a727ccb0216'::uuid, -- aurora: Alpine Dog Brewing Company
    'f567ac76-073b-5d0a-a0f6-cc4c02d9c3df'::uuid, -- denver: Vanishing West Ciders
    'f567ac76-2d62-5257-8c8c-42cbbe63c0c2'::uuid, -- denver: Family Karaoke
    'f567ac76-2d9a-5a1a-97fe-cddd94a95d37'::uuid, -- denver: Gangnam GT Lounge & Karaoke
    'f567ac76-3206-5a41-a8dd-a8c1f9ff16c3'::uuid, -- denver: Habibi Hookah Lounge
    'f567ac76-3a21-53e7-be13-0dd8461310ba'::uuid, -- denver: Travelling Mercies
    'f567ac76-40a5-5113-b009-39fc20cea10c'::uuid, -- denver: Stanley Beer Hall
    'f567ac76-6778-5fc1-8320-0a3c72e77830'::uuid, -- denver: A Bit Twisted Brewpub
    'f567ac76-6fb9-5b3d-91a7-624a0f04eb67'::uuid, -- denver: Whispers
    'f567ac76-84f6-5a56-9a36-1d48c8431373'::uuid, -- denver: Thank Sool Pocha
    'f567ac76-9db5-5c46-9fe2-8a880e99166a'::uuid, -- denver: Zephyr Lounge
    'f567ac76-a2af-5750-89c2-fbd0bbf579cd'::uuid, -- denver: Club Fuego Fuego
    'f567ac76-acc5-5fd9-a328-22c82cb8ce72'::uuid, -- denver: Molcajete
    'f567ac76-c399-55e9-aea1-3f7b807cd8ec'::uuid, -- denver: Muse Noraebang
    'f567ac76-f8d4-548f-a9d8-07756da33a32'::uuid, -- denver: Stampede Mesquite Grill & Dance Emporium
    'f572bef2-1047-57b9-8019-c4bbf68e9ac4'::uuid, -- los-angeles: Prendido de Noche
    'f572bef2-27c0-53fe-a9b4-2f248e4ae354'::uuid, -- los-angeles: Falcon North
    'f572bef2-2fa2-5662-b918-cb6979a1850a'::uuid, -- los-angeles: The Hideaway
    'f572bef2-3a91-5a3f-92f7-16b23ac60fb5'::uuid, -- los-angeles: Midway Bar
    'f572bef2-558f-580e-8c98-1082a9e1ea3d'::uuid, -- los-angeles: Phantom Carriage Brewery
    'f572bef2-7cea-516e-839c-ad9e6b5927e4'::uuid, -- los-angeles: Torrance Brew Yard
    'f572bef2-7fca-5a92-809d-429968634c1e'::uuid, -- los-angeles: Hi N Dry
    'f572bef2-8a39-535e-9513-f4549a0cd123'::uuid, -- los-angeles: New Wave Restaurant
    'f572bef2-a1ca-57f0-89fa-8308cc63402c'::uuid, -- los-angeles: Seahawk Cocktail Lounge
    'f572bef2-b102-52a7-b6ac-2fec14a7cf27'::uuid, -- los-angeles: Flux
    'f572bef2-b28f-5fe0-b6cb-712521fe489e'::uuid, -- los-angeles: The Honest Abe Cider House & Meadery
    'f572bef2-ba2a-5439-89cb-8eb1c6d4e367'::uuid, -- los-angeles: Malecon
    'f53315e6-0583-5992-bb94-d0779c472450'::uuid, -- mesa: Cactus Cantina
    'f53315e6-6379-5713-8c8f-294b4d711346'::uuid, -- mesa: Scottsdale Elks #2148
    'f53315e6-6c54-531f-b239-8966c1cead74'::uuid, -- mesa: Kavasutra Kava Bar
    'f53315e6-c2c2-5dff-a54a-59121e9a8fc1'::uuid, -- mesa: Philly's Sports Grill
    'f53315e6-f411-58e9-9180-93f5a28b1e43'::uuid, -- mesa: The Shop Beer Co.
    'f5702a44-0352-50c4-be58-085c61411482'::uuid, -- oakland: Aces
    'f5702a44-04b7-5c70-bbef-2743080cb0e1'::uuid, -- oakland: Hole In The Wall
    'f5702a44-07a3-5cf8-a685-a413050afd94'::uuid, -- oakland: 83 Proof
    'f5702a44-0ab7-53dd-bed7-5e06e33d2b4d'::uuid, -- oakland: The Mortimer
    'f5702a44-0c18-54c9-9cd9-2faa1ef6b90a'::uuid, -- oakland: The Barrel Room
    'f5702a44-0dbd-5dca-9857-7459e06ce4a1'::uuid, -- oakland: Bodega Wine Bar
    'f5702a44-0e39-57a7-9eb5-d2a7cd3b8f6f'::uuid, -- oakland: Sutter Station Tavern
    'f5702a44-1185-5866-9c98-5025517f0f3e'::uuid, -- oakland: Sool Bar and Lounge
    'f5702a44-1721-5a5f-832f-dd9fe516e920'::uuid, -- oakland: House of Shields
    'f5702a44-17fc-525a-8db4-25100a54b965'::uuid, -- oakland: Sutter Pub & Restaurant
    'f5702a44-1d31-50aa-b3ac-e44c518b52ea'::uuid, -- oakland: Hotel Utah Saloon
    'f5702a44-1f23-5a2f-9e1c-9c81cbf453e8'::uuid, -- oakland: Louie's Bar
    'f5702a44-267f-5d1e-a7d3-06d7134d2d55'::uuid, -- oakland: Victory Hall & Parlor
    'f5702a44-281b-5d53-be80-bd5f24a71cef'::uuid, -- oakland: Pops
    'f5702a44-2c98-5206-83f6-d39228f6ae62'::uuid, -- oakland: Harlan Records
    'f5702a44-2e22-54cf-839e-71d76136029e'::uuid, -- oakland: Gold Bar Distillery
    'f5702a44-3877-5367-b459-6508d5914ecd'::uuid, -- oakland: Bella
    'f5702a44-3943-5602-88ac-acb84558bce7'::uuid, -- oakland: 620 Jones
    'f5702a44-3a74-59de-9950-26c6dce62783'::uuid, -- oakland: SPiN SF
    'f5702a44-3c72-50b1-9385-c42d57ccce24'::uuid, -- oakland: The Endup
    'f5702a44-3e17-5d3b-ae03-df9941b61893'::uuid, -- oakland: Bar Agricole
    'f5702a44-3e84-5993-8896-608b572ce862'::uuid, -- oakland: Bartlett Hall
    'f5702a44-3f80-553c-b480-1cb578a07fa9'::uuid, -- oakland: Halcyon
    'f5702a44-4864-5fd9-aae1-4629158d4548'::uuid, -- oakland: Obscenity Bar & Lounge
    'f5702a44-4928-5cd6-a931-477a40b4f0ed'::uuid, -- oakland: El Chato
    'f5702a44-497d-5b66-b554-dce7c3f56a1c'::uuid, -- oakland: Wreck Room
    'f5702a44-4a46-5253-8925-b9c2809a3ab7'::uuid, -- oakland: The Stud
    'f5702a44-4eaf-596e-a802-3390a8224dff'::uuid, -- oakland: Azucar Lounge
    'f5702a44-5103-507e-ba48-845e164a5a0d'::uuid, -- oakland: Barebottle Brewing
    'f5702a44-51cb-5cb7-9e9f-49d44acf91b6'::uuid, -- oakland: Elements Bar and Lounge
    'f5702a44-5482-55ef-86af-6fcff4c7c695'::uuid, -- oakland: HolyCraft Brewery
    'f5702a44-56a6-5a27-bde6-09e45c232cbc'::uuid, -- oakland: Liquid Gold
    'f5702a44-585c-5802-b596-927889b7e8cb'::uuid, -- oakland: Sam's Tavern
    'f5702a44-5f62-5ae7-a48d-961d4edd5b6c'::uuid, -- oakland: 724 Hookah Lounge
    'f5702a44-608e-5de0-8a36-bf6acaabbf23'::uuid, -- oakland: Bar VIA
    'f5702a44-62b0-5a45-bb2c-12393ba63235'::uuid, -- oakland: Barebottle Taproom
    'f5702a44-62c7-506f-a61b-b33320a46416'::uuid, -- oakland: Tony Nik's Cafe
    'f5702a44-67eb-512c-99fb-50824be7297c'::uuid, -- oakland: 1015 Folsom
    'f5702a44-68a0-5781-9641-491251c7b014'::uuid, -- oakland: Royal Exchange
    'f5702a44-6a8f-550d-958d-b67016aa8b1f'::uuid, -- oakland: Bimbo's 365 Club
    'f5702a44-74dc-54b6-a082-554046e9b765'::uuid, -- oakland: Butter
    'f5702a44-7621-5e9a-9152-9507c9cf0072'::uuid, -- oakland: Cat Club
    'f5702a44-7661-5196-8e9b-8685df1eaea4'::uuid, -- oakland: Third Rail
    'f5702a44-77f4-54fc-a92f-669f405d487c'::uuid, -- oakland: Monarch
    'f5702a44-7855-5a13-97ac-4053e984503f'::uuid, -- oakland: Ruth’s at Treat Street
    'f5702a44-7d10-5f5a-b0ff-d4d28f63af9c'::uuid, -- oakland: 15 Romolo
    'f5702a44-800b-57cb-9e54-3c661d90d4bf'::uuid, -- oakland: Cityscape Lounge
    'f5702a44-80d9-5fc9-ad86-d1f78c42f0ce'::uuid, -- oakland: Vinorosso Enoteca
    'f5702a44-8849-5984-9a46-205c72202825'::uuid, -- oakland: Love + Propaganda
    'f5702a44-88d0-5582-8bfd-7b370d9dc482'::uuid, -- oakland: The Royale
    'f5702a44-89f7-54d7-a002-25a57d15dcf3'::uuid, -- oakland: La Rocca's Corner
    'f5702a44-8ab7-5889-8b29-d0c44f123ff1'::uuid, -- oakland: Woodbury
    'f5702a44-8f68-560e-82f0-b057d8131f2a'::uuid, -- oakland: Charmaine's rooftop bar
    'f5702a44-9331-5cfb-b772-53ba2cc54d49'::uuid, -- oakland: 58 Social
    'f5702a44-979d-5fe7-b28f-3260158f2bb4'::uuid, -- oakland: Wild Side West
    'f5702a44-9a89-5fc3-baf0-8884d3f8c579'::uuid, -- oakland: The Budda Nightclub
    'f5702a44-9e59-52d5-81d6-21918a200a94'::uuid, -- oakland: Cigar Bar
    'f5702a44-a050-5ebc-8eed-85bccc596092'::uuid, -- oakland: The Nite Cap
    'f5702a44-a085-593e-b023-051de42f18e1'::uuid, -- oakland: Shoji
    'f5702a44-aaa5-5550-a247-3a99fc2c5b75'::uuid, -- oakland: The View Lounge
    'f5702a44-aaa9-539b-929e-b4512cce5bf5'::uuid, -- oakland: Starlite Room
    'f5702a44-b7f9-5738-b781-1e3af704e9ce'::uuid, -- oakland: AJ's Bar
    'f5702a44-b929-5018-95cc-e5ed2156f764'::uuid, -- oakland: Harmonic Brewing
    'f5702a44-bbfc-5e3b-9f66-438f69222bad'::uuid, -- oakland: Modernist
    'f5702a44-c094-536e-93b3-9f8561aefea2'::uuid, -- oakland: The Grand
    'f5702a44-c35d-56f1-956f-632ea51fd0e5'::uuid, -- oakland: Black cat
    'f5702a44-c45b-55f8-b923-4bc23d3aaf58'::uuid, -- oakland: Temple Night Club
    'f5702a44-c56e-503a-9e72-9a7ee5f2cf92'::uuid, -- oakland: Mezzanine
    'f5702a44-c6cf-5e73-b610-b9a5aa245e11'::uuid, -- oakland: DNA Lounge
    'f5702a44-cbfe-5221-a376-c9d5e8a3b13a'::uuid, -- oakland: Calle-11
    'f5702a44-cf44-55e4-bec3-157bde73b7bd'::uuid, -- oakland: Southside Spirit House
    'f5702a44-daac-53a3-9d4a-312124e859c0'::uuid, -- oakland: Asiento
    'f5702a44-ddc4-54b2-933a-8f35bc6f6091'::uuid, -- oakland: Sequoia Sake tasting room
    'f5702a44-de49-5568-8cb4-afd00d425f85'::uuid, -- oakland: Atlas Tap Room
    'f5702a44-de81-5143-a4fb-edd6f64227dc'::uuid, -- oakland: Hawthorn
    'f5702a44-e1b1-5563-9b99-0ed03bdb1ce6'::uuid, -- oakland: Irish Bank
    'f5702a44-e1ee-50be-b97c-122aaee30fee'::uuid, -- oakland: Hop Oast
    'f5702a44-e5d8-5eaf-acf7-49b1925e208e'::uuid, -- oakland: Alchemist
    'f5702a44-e5e6-51ec-ae8e-57e556b66a32'::uuid, -- oakland: Pied Piper
    'f5702a44-e63f-54d9-9f76-80b07ac33a80'::uuid, -- oakland: Tonga Room & Hurricane Bar
    'f5702a44-e73c-5f06-9457-f77d6c1eac94'::uuid, -- oakland: Homestead
    'f5702a44-ea93-53a6-9270-273358b86e4a'::uuid, -- oakland: 21st Amendment Brewery
    'f5702a44-ef0d-5623-a818-9df67d6e2d31'::uuid, -- oakland: The Vault Garden
    'f5702a44-f58c-57d3-ac9a-0adedd4690a8'::uuid, -- oakland: Aunt Charlies Lounge
    'f5702a44-f667-59e7-a2b5-7b4b97263e16'::uuid, -- oakland: Moongate Lounge
    'f5702a44-f706-53c5-836a-a935f04eed1a'::uuid, -- oakland: 111 Minna Gallery
    'f5702a44-f96d-502d-be92-08ff952db8f1'::uuid, -- oakland: F8
    'f5702a44-fbba-5822-9faf-7c66f9bf80aa'::uuid, -- oakland: El Toro Nightclub
    'f5702a44-fbc7-5bd4-ad0b-774b8e3b912c'::uuid, -- oakland: Oasis
    'f5702a44-fdc0-5bea-affe-5e6e92373a65'::uuid, -- oakland: Paname
    'f5702a44-fe6a-50f1-9ae9-84a4bc2d39e4'::uuid, -- oakland: The Treasury
    'f57db18f-0261-5b4b-86ff-d48819cab82c'::uuid, -- phoenix: Darkstar
    'f57db18f-0287-5b18-a2b2-3a549b69e1da'::uuid, -- phoenix: The Canal Club
    'f57db18f-038e-5c66-8951-998d093efd7e'::uuid, -- phoenix: Catalyst Crafted Ales
    'f57db18f-05a5-5393-993b-98454821a292'::uuid, -- phoenix: Dierks Bentley's Whiskey Row Tempe
    'f57db18f-05ac-5b23-a799-f4535755b6d1'::uuid, -- phoenix: Low Key Piano Bar
    'f57db18f-07c2-5d7d-9957-760d94ffa198'::uuid, -- phoenix: Baseline Sports Pub
    'f57db18f-0b35-5e85-8be3-f7bbccd50ca9'::uuid, -- phoenix: Fate Brewing Company
    'f57db18f-15d3-5304-a29e-60e5ea3576c2'::uuid, -- phoenix: Playa Bar
    'f57db18f-18b6-5f68-b156-4e59ea32a497'::uuid, -- phoenix: Varsity Tavern
    'f57db18f-1997-5c23-ac87-758420a1ccc2'::uuid, -- phoenix: Q & Brew
    'f57db18f-19c8-52d1-9030-2f43790ea846'::uuid, -- phoenix: Devil's Hideaway
    'f57db18f-1ad5-5198-98e7-f21ebc937a1b'::uuid, -- phoenix: Palo Verde Lounge
    'f57db18f-1d01-5e93-9118-e9dd806d30ed'::uuid, -- phoenix: Al-Omda Hookah Lounge & Cafe
    'f57db18f-1f3a-524f-9ef5-044a1c63814c'::uuid, -- phoenix: Clancy's Pub
    'f57db18f-2067-5272-905b-fdbaa64694f2'::uuid, -- phoenix: Howler's Restaurant & Sports Bar
    'f57db18f-209b-5e37-87cb-46e660c1cf7a'::uuid, -- phoenix: Casablanca
    'f57db18f-23e6-546f-986a-42502fc58a4e'::uuid, -- phoenix: Prankster's Too
    'f57db18f-241b-5124-8a73-67888353fb79'::uuid, -- phoenix: Rusty Spur Saloon
    'f57db18f-2442-5437-9f21-cce3a4ddeeba'::uuid, -- phoenix: Pub Rock
    'f57db18f-27b6-5abe-a206-74b9b0532f0e'::uuid, -- phoenix: Brick & Barley A Neighborhood Bar
    'f57db18f-3363-530b-b4b8-6dab91aeca5b'::uuid, -- phoenix: Memo's Hookah Lounge
    'f57db18f-38b3-56a8-8312-3be9af54acf5'::uuid, -- phoenix: The Mint
    'f57db18f-3e72-5f46-ac1f-9d3f33bc1ea6'::uuid, -- phoenix: Spokes on Southern
    'f57db18f-40ed-519b-a79a-623bdec3307c'::uuid, -- phoenix: Bar Louie
    'f57db18f-4199-5146-9077-4b470c8a98e3'::uuid, -- phoenix: Arizona Distilling Co.
    'f57db18f-48db-5cda-a3e9-ff90df6f815c'::uuid, -- phoenix: Born & Bred
    'f57db18f-49e5-5c74-b885-216333d6df4d'::uuid, -- phoenix: Castro's Cigar Lounge & Bar
    'f57db18f-4c98-5459-b77b-56e4dbda0b97'::uuid, -- phoenix: Pretty please lounge
    'f57db18f-549b-56e2-a538-685da265b069'::uuid, -- phoenix: Time Out Lounge
    'f57db18f-55e6-5c9e-a686-45c77bcad219'::uuid, -- phoenix: Taste of Tops
    'f57db18f-58e3-5547-873c-76e9a63dffe9'::uuid, -- phoenix: Sunbar Tempe
    'f57db18f-5e09-5a2e-9388-ab8d58c17eb1'::uuid, -- phoenix: DJ's of Scottsdale
    'f57db18f-5e2d-5231-bb3a-d3b027405afe'::uuid, -- phoenix: Scapegoat
    'f57db18f-6130-5c58-8bcf-a22c27a29c36'::uuid, -- phoenix: Duke's Sports Bar and Grill
    'f57db18f-61ae-5974-875f-0d02c6ad080a'::uuid, -- phoenix: Zipps Sports Grill
    'f57db18f-653d-581b-a3e8-9acc87569f66'::uuid, -- phoenix: Mill Cue Club Bar & Billiards
    'f57db18f-67d8-5233-9689-94a0b1676963'::uuid, -- phoenix: Cherry Lounge & Pit
    'f57db18f-6858-5214-8eac-c1e30c7b0264'::uuid, -- phoenix: Boondocks Patio & Grill Tempe
    'f57db18f-6de2-5800-941a-d08dbe760c53'::uuid, -- phoenix: TT Roadhouse
    'f57db18f-7014-5772-a711-5ce8df62578b'::uuid, -- phoenix: The Dark Side
    'f57db18f-708a-5856-a1cb-94e065ecc716'::uuid, -- phoenix: Rockbar Inc
    'f57db18f-70a8-510b-8f9c-ac8c2dc72012'::uuid, -- phoenix: Kazimierz World Wine Bar
    'f57db18f-783f-5407-91d6-45803830fc0c'::uuid, -- phoenix: Doc N Eddy's
    'f57db18f-79f2-537d-a97f-e2f621754f6a'::uuid, -- phoenix: Rift Wine + Tap
    'f57db18f-8360-5fe1-8928-2f41698eb292'::uuid, -- phoenix: Jupe's
    'f57db18f-8620-56f9-9f72-6006296af0cd'::uuid, -- phoenix: Arizona Craft Brewer's Guild
    'f57db18f-8a61-5dad-8d61-fe9b2c4c654e'::uuid, -- phoenix: Woodshed
    'f57db18f-8efb-5eeb-80a1-4b791f705a39'::uuid, -- phoenix: O’Kelley’s Sports Bar & Grill
    'f57db18f-8f7d-523e-9eaa-ed5e2d6e2f19'::uuid, -- phoenix: Oliveo Cafe & Hookah Lounge
    'f57db18f-92e3-5e6c-99c0-15f9401afaab'::uuid, -- phoenix: Two Brothers
    'f57db18f-9ac3-565b-b784-756a7073c5c8'::uuid, -- phoenix: Huss Brewing
    'f57db18f-9c8d-5cf3-9cb5-267af7a4784e'::uuid, -- phoenix: Syndey's
    'f57db18f-a31e-5ddf-af8d-1dd34e214512'::uuid, -- phoenix: Pattie’s 1st Avenue Lodge
    'f57db18f-a537-5215-8b55-29e81210d276'::uuid, -- phoenix: Hop Social Tavern
    'f57db18f-a5d1-53b3-a1b3-60f8847f8aa5'::uuid, -- phoenix: Monkey Pants Bar & Grill
    'f57db18f-a867-519f-988f-81d7566d9323'::uuid, -- phoenix: Four Peaks Wilson
    'f57db18f-a880-56ae-9d5f-b77c6239ab61'::uuid, -- phoenix: EVO
    'f57db18f-aef4-5a93-a64b-f5b37ab7833f'::uuid, -- phoenix: Coach House
    'f57db18f-b047-5d70-9230-4371c0c759b9'::uuid, -- phoenix: Teakwoods
    'f57db18f-b927-5d2d-ba5e-ac333b18ea28'::uuid, -- phoenix: Roadhouse
    'f57db18f-bbe2-552c-8763-5ef161c9f134'::uuid, -- phoenix: Third Base Bar
    'f57db18f-be25-5ee1-8772-140ad1a2883b'::uuid, -- phoenix: Mill's Modern Social
    'f57db18f-bebb-5104-8b3e-005af4cec4cd'::uuid, -- phoenix: AliBaba Hookah Lounge & Cafe
    'f57db18f-c3d4-5b7f-bce1-7739659ffa72'::uuid, -- phoenix: ReVive
    'f57db18f-c4ed-53d4-a2e4-2c222bc774f8'::uuid, -- phoenix: H.O.P. Central Brewing Company and Taproom
    'f57db18f-c6d2-514d-8afe-ab081ec781f6'::uuid, -- phoenix: Casey Moore's Oyster House
    'f57db18f-cadd-56df-b247-bc79898219e0'::uuid, -- phoenix: Boondocks Patio & Grill Scottsdale
    'f57db18f-d0c2-57a5-8be9-b06468b80bcf'::uuid, -- phoenix: Trevor's Bar & Lounge
    'f57db18f-d199-5d85-819f-5c6dadb50324'::uuid, -- phoenix: Idle Hands
    'f57db18f-d316-50c8-9492-40e7b004deb9'::uuid, -- phoenix: Casa Amigos
    'f57db18f-d6f1-51e7-b814-1eb00c7a09d9'::uuid, -- phoenix: Pour Decisions Patio & Kitchen
    'f57db18f-d760-5eb6-be45-6e0c2b84d475'::uuid, -- phoenix: Hi-Fi Kitchen & Cocktails
    'f57db18f-d7b8-5174-a213-30012a15f2f1'::uuid, -- phoenix: Counter Intuitive
    'f57db18f-d9f6-5e98-ab7b-9813185d271e'::uuid, -- phoenix: Hundred Mile Brewing Company
    'f57db18f-dc55-5a29-94b2-6c2f2fe6c476'::uuid, -- phoenix: The Lodge Sasquatch Kitchen
    'f57db18f-dcae-55d5-a8ae-8cd1742511b0'::uuid, -- phoenix: Sawtooth Bar & Grill
    'f57db18f-dce9-5d3d-a713-77c9082a7fd3'::uuid, -- phoenix: Craft 64
    'f57db18f-ddfc-5246-a014-c849ff7fc810'::uuid, -- phoenix: Hoookahmania
    'f57db18f-e46f-54dd-81ee-6c001426585c'::uuid, -- phoenix: Skysill Rooftop Lounge
    'f57db18f-e7c7-5ac2-8773-e3eac3bf9749'::uuid, -- phoenix: Wasted Grain
    'f57db18f-ebcd-56d6-928e-a77af104a37e'::uuid, -- phoenix: Pedal Haus Brewery
    'f57db18f-ec6e-5db2-b158-b93b22560337'::uuid, -- phoenix: Maya Day and Night Club
    'f57db18f-ec8b-5445-ace6-e582ab95636c'::uuid, -- phoenix: SaltFire Brewery Co Taphouse
    'f57db18f-eea3-5924-b0aa-b36c790a6e00'::uuid, -- phoenix: Alibi
    'f57db18f-f0dc-548b-ab37-a07abbaf5c47'::uuid, -- phoenix: Boston's Bar & Grille
    'f57db18f-f2d1-5953-a3f1-9645136b74a9'::uuid, -- phoenix: Bitters Cocktail Bar & Food
    'f57db18f-f422-5829-9b3b-496315808187'::uuid, -- phoenix: CASA
    'f57db18f-f92b-5715-8433-ebb4903d0ffe'::uuid, -- phoenix: The Tipsy Taps and Grill
    'f57db18f-fa02-52b7-8737-8958e88d4f6b'::uuid, -- phoenix: Bar Bambino
    'f57db18f-fcff-5a69-81da-81ff51bfbec8'::uuid, -- phoenix: Fat Tuesday
    'f57991f3-04dc-52f1-9d1b-40e88d3d77e9'::uuid, -- san-francisco: Missouri Lounge
    'f57991f3-0915-5146-b1aa-01f5792914f4'::uuid, -- san-francisco: Yeti Sports Bar and Restaurant
    'f57991f3-0c3b-5155-bc83-0dd3e1c38ca9'::uuid, -- san-francisco: Study Hall Rooftop Lounge
    'f57991f3-0c6e-563e-8d9d-d8f4f360c1e7'::uuid, -- san-francisco: Almanac West Oakland Clubhouse
    'f57991f3-10e2-51c1-a4f4-0217a9dcb8f2'::uuid, -- san-francisco: Bar Panisse
    'f57991f3-124e-550e-a686-dff1b917a19c'::uuid, -- san-francisco: Bar Shiru
    'f57991f3-13a3-56f9-8125-8f19e37aaf66'::uuid, -- san-francisco: Claremont Lobby Lounge & Bar
    'f57991f3-1753-5290-97e8-bc78c7c2b34c'::uuid, -- san-francisco: Ocean View Brew Works
    'f57991f3-19ba-5440-8e53-628ceab83c26'::uuid, -- san-francisco: Faction Brewing Tasting Room
    'f57991f3-2164-5bd7-9c1c-607764682567'::uuid, -- san-francisco: AC Lounge
    'f57991f3-2858-5286-bb50-98ac2bfe78e1'::uuid, -- san-francisco: Mad Oak
    'f57991f3-2a2b-570d-8048-79c8240288d2'::uuid, -- san-francisco: Almanac
    'f57991f3-2aad-5fed-849b-ab3d80c19437'::uuid, -- san-francisco: Seventh West
    'f57991f3-2f50-5f22-9d47-dc1236842cc6'::uuid, -- san-francisco: Brix Factory Brewing
    'f57991f3-314f-58cc-a2ed-f2a646605619'::uuid, -- san-francisco: 1400 Bar & Grill
    'f57991f3-3400-5dcc-a193-08047064459b'::uuid, -- san-francisco: Au
    'f57991f3-3497-5730-9312-6ce394c3c640'::uuid, -- san-francisco: Branch Line Bar
    'f57991f3-3597-57a1-9c2a-dcae3e6880a3'::uuid, -- san-francisco: Roses on Adeline
    'f57991f3-3748-5c82-a3c0-cd641636aada'::uuid, -- san-francisco: Lemon Drop
    'f57991f3-374a-5753-b2f0-ab51961aed4a'::uuid, -- san-francisco: Complex Oakland
    'f57991f3-3fc2-5cce-8acc-1095b0c4a30f'::uuid, -- san-francisco: Beeryland
    'f57991f3-43d5-54f8-a0ca-695f53f790f9'::uuid, -- san-francisco: Alta Vina
    'f57991f3-46ef-516e-b613-a5270d21a30b'::uuid, -- san-francisco: Temescal Brewing
    'f57991f3-4970-5e65-8e56-88961016857b'::uuid, -- san-francisco: Hotsy Totsy Club
    'f57991f3-4a44-5635-8405-7ea14beb7006'::uuid, -- san-francisco: 924 Gilman
    'f57991f3-4da0-52f0-9feb-666148087533'::uuid, -- san-francisco: The Alley
    'f57991f3-5156-51df-8ff8-6d2c79cd1dc7'::uuid, -- san-francisco: Ghost Town Brewing
    'f57991f3-548c-5c07-b4f4-3a692bb4bdb0'::uuid, -- san-francisco: Club Mallard
    'f57991f3-5958-5792-888a-984392208a6e'::uuid, -- san-francisco: Tupper & Reed
    'f57991f3-5b36-5254-aaeb-0d294dea9305'::uuid, -- san-francisco: Gilman Brewing Company
    'f57991f3-5cf1-50af-805e-9a15926712bd'::uuid, -- san-francisco: Dezi's Lounge
    'f57991f3-5d7f-51e6-9b0f-afeb41e243ac'::uuid, -- san-francisco: Riggers loft
    'f57991f3-5e70-519c-bb03-f38c73394c49'::uuid, -- san-francisco: Fluid510
    'f57991f3-685e-57e9-9927-5f672d58cad2'::uuid, -- san-francisco: 355
    'f57991f3-68ca-5482-abd5-c13b9beaf099'::uuid, -- san-francisco: Triple Rock Brewery
    'f57991f3-69bd-5664-8e18-d37d4205834e'::uuid, -- san-francisco: Beta Lounge
    'f57991f3-71e9-5b8a-b5cf-3a6be477a29a'::uuid, -- san-francisco: Elevation 66
    'f57991f3-7549-5767-80b3-e4e05d0584c4'::uuid, -- san-francisco: Birrieria Potrillo Restaurant and Bar
    'f57991f3-7e12-512c-a274-02ee36893893'::uuid, -- san-francisco: Clio’s Bookshop
    'f57991f3-8611-53b4-950b-f4de89c2cff4'::uuid, -- san-francisco: Heinold's First and Last Chance Saloon
    'f57991f3-8a40-540b-91e3-a8287242e2e2'::uuid, -- san-francisco: Ceremony
    'f57991f3-9208-563c-b8ab-e9fabfa8567e'::uuid, -- san-francisco: 51 & Tel
    'f57991f3-9b2d-5dae-a757-6e3a87945b96'::uuid, -- san-francisco: Spats
    'f57991f3-a1c5-5459-a43b-e0e4fb93048b'::uuid, -- san-francisco: Oakland Athletic Club
    'f57991f3-a2c4-501e-b322-481844388b3d'::uuid, -- san-francisco: The Starry Plough
    'f57991f3-a78b-59b6-a107-73f4211d345e'::uuid, -- san-francisco: Aisle5
    'f57991f3-a901-555a-b90b-b3d3bd20e293'::uuid, -- san-francisco: The Double Standard
    'f57991f3-a9b3-597f-8f54-792df58782e7'::uuid, -- san-francisco: Kip's Bar and Grill
    'f57991f3-a9f4-5776-b45b-8b1ad7bc15de'::uuid, -- san-francisco: Wondrous Brewing Company
    'f57991f3-ae8c-539b-96c6-c20bdfbc62d4'::uuid, -- san-francisco: Zanzi
    'f57991f3-b090-517d-abed-cf55ed724a06'::uuid, -- san-francisco: Swell Bar
    'f57991f3-b442-514a-8f4e-cc8c8c2a2b93'::uuid, -- san-francisco: The Broken Rack
    'f57991f3-b453-5a53-a1ad-53e93e53fa34'::uuid, -- san-francisco: Armistice Brewing Company
    'f57991f3-b682-5cf3-992d-ede37184b58b'::uuid, -- san-francisco: Adega Azul
    'f57991f3-b7e9-5820-8420-6027f576b53c'::uuid, -- san-francisco: Arthur Mac's Tap & Snack
    'f57991f3-bbbd-57b8-841f-c7298ff94182'::uuid, -- san-francisco: The Rare Barrel
    'f57991f3-bfb6-5e6a-9217-bfd73ffbd135'::uuid, -- san-francisco: Thee Stork Club
    'f57991f3-c300-5bff-8060-d4369abbfd99'::uuid, -- san-francisco: 19th Street Station
    'f57991f3-c8df-52d3-ad00-331a07e494cb'::uuid, -- san-francisco: Fieldwork Brewing Co.
    'f57991f3-c96e-55f3-a0fb-da08b1127734'::uuid, -- san-francisco: Oakland Metro Opera House
    'f57991f3-ccdb-52ae-a829-ecb91bfced0e'::uuid, -- san-francisco: Kensington Circus Pub
    'f57991f3-ce25-531c-851a-650b565589ec'::uuid, -- san-francisco: Bay Grape
    'f57991f3-cf07-5086-90d3-f9aecec01a6d'::uuid, -- san-francisco: The Lodge
    'f57991f3-cf68-5a9f-afbb-4ffaaad14f1c'::uuid, -- san-francisco: Sláinte Pub & Grub
    'f57991f3-d1da-5966-b135-358009ff3e7a'::uuid, -- san-francisco: Aloha Club
    'f57991f3-d22b-5735-aa6b-711e17707587'::uuid, -- san-francisco: Bank Club Cafe
    'f57991f3-d7d3-5587-9419-1995581edd40'::uuid, -- san-francisco: The Avenue
    'f57991f3-dbec-517b-b39b-666a72d0fb86'::uuid, -- san-francisco: Wright & Brown Distilling Co. Bar
    'f57991f3-e0cd-5673-a022-1fae2eaf282f'::uuid, -- san-francisco: Jupiter
    'f57991f3-eb9f-5405-853f-2e4f8ac405df'::uuid, -- san-francisco: EZ's Lounge
    'f57991f3-efef-54e7-ad2e-c3e075a3ad6c'::uuid, -- san-francisco: Acme Bar
    'f57991f3-fad7-5a60-86ce-8bc5fb5393d1'::uuid, -- san-francisco: Crybaby
    'f57991f3-feb6-5ec0-a991-ebfaed39f932'::uuid -- san-francisco: Room 389
  );
