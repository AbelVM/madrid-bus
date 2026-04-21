# Madrid Bus

This app renders animated bus trips from GTFS data using Deck.gl and MapLibre GL JS.

Due to its intrinsic nature, this app is GPU heavy and might be limited by your computer specs.

As of the date of the first upload, the Madrid data used includes:

- routes: 236
- routeShapes: 470 (A->B and B->A)
- stops: 4919
- trips: 87422

Its UI supports the following languages out of the box:

- Spanish
- Català
- Euskera
- Galego
- Portuguese
- French
- English
- German
- Russian
- Chinese
- Japanese

## Quick start

0. Get fresh data and tune the app for your city:

* Download the latest GTFS files for your city ([Madrid data](https://datos.emtmadrid.es/dataset/gtfs-de-emtmadrid)) and extract the files from the zip into `data_raw` folder
* Open `main.js` and tune `CENTER` values of undefinedthe map to fit your needs

```javascript
const CENTER = { 
  longitude: -3.7038, 
  latitude: 40.4168, 
  zoom: 15, 
  pitch: 45, 
  bearing: 0 
};
```

* Update the texts in `l10n_locales.js` if needed. If you want to force a language instead of using the browser one, you need to open `l10n_manager.js` and give `forcedLanguage` parameter a value.

1. Install dependencies:

```bash
npm install
```

2. Process the raw GTFS files to get normalized data ready to be used by the app

```bash
npm run build:gtfs
```

3. Run dev server to verify:

```bash
npm run dev
```

4. Open `http://localhost:5173` (Vite default) or follow the console output.

5. Build the production version of the app

```bash
npm run build
```

6. Deploy the contents of `dist` folder wherever you want. For GitHub pages:

```bash
# install
$ npm install push-dir --save-dev

# usage
$ npx push-dir --dir=dist --branch=gh-pages
```

