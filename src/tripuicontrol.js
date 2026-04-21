import { formatSeconds, getDefaultServiceDate, parseYmdValue, stableSetArray, toDateInputValue } from './utils.js';
import { PowerThrottle } from 'performance-helpers/powerThrottle';
import { getL10n } from './l10n_managerr.js';

export default class TripUIControl {
  constructor({ onChange = () => {}, onHoverRoute = () => {}, onLeaveRoute = () => {}, serviceDates = [], routeOptions = [], l10n = getL10n() } = {}) {
    this.onChange = onChange;
    this.onHoverRoute = onHoverRoute;
    this.onLeaveRoute = onLeaveRoute;
    this._changeThrottle = new PowerThrottle({ capacity: 1, refillRate: 15 });
    this._pendingChangeTimeout = null;
    this._pendingChangePayload = null;
    this._pendingChangeDelay = 50;
    this.serviceDates = serviceDates;
    this.routeOptions = Array.isArray(routeOptions)
      ? [...routeOptions].sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }))
      : [];
    this.state = {
      date: getDefaultServiceDate(serviceDates),
      time: 8 * 3600,
      speed: 10,
      trailLength: 60,
      routes: new Set(this.routeOptions.map((route) => route.id)),
      showBuildings: true,
      open: typeof window !== 'undefined' && window.innerWidth <= 720 ? false : true
    };
    this._container = null;
    this._routeList = null;
    this._routeItems = new Map();
    this.l10n = l10n;
  }

  _formatCurrentTimeLabel(formattedTime) {
    return this.l10n.currentTime.replace('{time}', formattedTime);
  }

  _formatSpeedLabel(value) {
    return this.l10n.speedValue.replace('{value}', String(value));
  }

  _formatTrailLabel(value) {
    if (Number(value) === 0) {
      return this.l10n.trailDisabled;
    }
    return this.l10n.secondsValue.replace('{value}', String(value));
  }

  onAdd(map) {
    this._map = map;
    this._container = document.createElement('div');
    this._container.className = 'maplibregl-ctrl maplibregl-ctrl-group trip-ui-ctrl';
    const controlNode = this._render();
    if (controlNode) this._container.appendChild(controlNode);
    this._cacheElements();
    this._updateDisplayedDateLabel(this.state.time);
    this._bindEvents();
    return this._container;
  }

  onRemove() {
    if (this._container && this._container.parentNode) {
      this._container.parentNode.removeChild(this._container);
    }
    this._map = null;
  }

  _createElement(tag, attrs = {}, children = []) {
    const element = document.createElement(tag);
    Object.entries(attrs).forEach(([key, value]) => {
      if (value === undefined || value === null) return;
      if (key === 'className') {
        element.className = value;
      } else if (key === 'checked') {
        element.checked = value;
      } else if (key === 'textContent') {
        element.textContent = value;
      } else if (key === 'htmlFor') {
        element.htmlFor = value;
      } else {
        element.setAttribute(key, String(value));
      }
    });

    const childrenArray = Array.isArray(children) ? children : [children];
    childrenArray.forEach((child) => {
      if (child === null || child === undefined) return;
      if (typeof child === 'string' || typeof child === 'number') {
        element.appendChild(document.createTextNode(String(child)));
      } else {
        element.appendChild(child);
      }
    });

    return element;
  }

  _render() {
    const minDate = this.serviceDates.length ? toDateInputValue(this.serviceDates[0]) : '';
    const maxDate = this.serviceDates.length ? toDateInputValue(this.serviceDates[this.serviceDates.length - 1]) : '';
    const dateValue = this.state.date || minDate;
    const formattedTime = this._formatTime(this.state.time);

    const sidebar = this._createElement('div', {
      id: 'trip-ui-sidebar',
      className: this.state.open ? 'open' : 'collapsed'
    });

    const l10n = this.l10n;
    const header = this._createElement('div', { className: 'trip-ui-header' });
    const headerText = this._createElement('div');
    const title = this._createElement('h1', { className: 'as-hot', textContent: l10n.appTitle });
    const currentTime = this._createElement('div', {
      id: 'trip-ui-current-time',
      className: 'trip-ui-current-time',
      textContent: this._formatCurrentTimeLabel(formattedTime)
    });
    headerText.append(title, currentTime);

    const toggleButton = this._createElement('button', {
      id: 'trip-ui-toggle',
      className: 'trip-ui-toggle-button',
      type: 'button',
      'aria-expanded': this.state.open,
      textContent: this.state.open ? l10n.toggleClose : l10n.toggleMenu
    });

    header.append(headerText, toggleButton);

    const panel = this._createElement('div', { id: 'trip-ui-panel' });
    panel.append(
      this._createElement('p', {}, l10n.introLine1),
      this._createElement('p', {}, [
        l10n.introLine2Start,
        this._createElement('a', { href: 'https://gtfs.org/', target: '_blank', textContent: l10n.gtfsLabel }),
        l10n.introLine2Middle,
        this._createElement('a', {
          href: 'https://datos.emtmadrid.es/dataset/gtfs-de-emtmadrid',
          target: '_blank',
          textContent: l10n.openDataPortal
        }),
        l10n.introLine2End
      ]),
      this._createElement('p', {}, l10n.heavyApp),
      this._createElement('label', {}, l10n.labelDate),
      this._createElement('div', { className: 'trip-ui-row' }, [
        this._createElement('input', {
          id: 'trip-ui-date',
          type: 'date',
          value: dateValue,
          min: minDate,
          max: maxDate
        }),
        this._createElement('span', {
          id: 'trip-ui-date-label',
          className: 'trip-ui-date-label',
          textContent: dateValue
        })
      ]),
      this._createElement('label', {}, l10n.labelHour),
      this._createElement('div', { className: 'trip-ui-row' }, [
        this._createElement('input', {
          id: 'trip-ui-time',
          type: 'range',
          min: 0,
          max: 86400,
          step: 300,
          value: this.state.time
        }),
        this._createElement('span', {
          id: 'trip-ui-time-label',
          textContent: formattedTime
        })
      ]),
      this._createElement('label', {}, l10n.labelSpeed),
      this._createElement('div', { className: 'trip-ui-row' }, [
        this._createElement('input', {
          id: 'trip-ui-speed',
          type: 'range',
          min: 1,
          max: 120,
          step: 1,
          value: this.state.speed
        }),
        this._createElement('span', {
          id: 'trip-ui-speed-label',
          textContent: this._formatSpeedLabel(this.state.speed)
        })
      ]),
      this._createElement('label', {}, l10n.labelTrailLength),
      this._createElement('div', { className: 'trip-ui-row' }, [
        this._createElement('input', {
          id: 'trip-ui-trail',
          type: 'range',
          min: 0,
          max: 300,
          step: 1,
          value: this.state.trailLength
        }),
        this._createElement('span', {
          id: 'trip-ui-trail-label',
          textContent: this._formatTrailLabel(this.state.trailLength)
        })
      ]),
      this._createElement('label', { className: 'trip-ui-toggle-label' }, [
        this._createElement('input', {
          id: 'trip-ui-buildings',
          type: 'checkbox',
          checked: this.state.showBuildings
        }),
        l10n.enable3DBuildings
      ]),
      this._createElement('div', { className: 'trip-ui-section' }, [
        this._createElement('div', { className: 'trip-ui-section-title' }, l10n.sectionRoutes),
        this._createElement('div', { className: 'trip-ui-route-actions' }, [
          this._createElement('button', {
            id: 'trip-ui-route-select-all',
            type: 'button',
            textContent: l10n.selectAll
          }),
          this._createElement('button', {
            id: 'trip-ui-route-select-none',
            type: 'button',
            textContent: l10n.selectNone
          })
        ]),
        this._createElement('div', {
          id: 'trip-ui-route-list',
          className: 'trip-ui-route-list'
        })
      ]),
      this._createElement('div', { className: 'footer' }, [
        l10n.madeWithLove,
        this._createElement('span', { className: 'as-hot heart', textContent: '♥' }),
        l10n.by,
        this._createElement('a', {
          href: 'https://www.linkedin.com/in/abelvazquez/',
          target: '_blank',
          textContent: 'Abel Vázquez Montoro'
        })
      ])
    );

    sidebar.append(header, panel);
    return sidebar;
  }

  setServiceDates(serviceDates) {
    this.serviceDates = serviceDates || [];
    if (this.serviceDates.length > 0) {
      const minDate = toDateInputValue(this.serviceDates[0]);
      const maxDate = toDateInputValue(this.serviceDates[this.serviceDates.length - 1]);
      const defaultDate = this.state.date || getDefaultServiceDate(this.serviceDates) || minDate;
      this.state.date = defaultDate;
      const dateInput = this._elements.dateInput;
      if (dateInput) {
        dateInput.min = minDate;
        dateInput.max = maxDate;
        dateInput.value = defaultDate;
      }
      this._updateDisplayedDateLabel(this.state.time);
    }
  }

  setRouteOptions(routeOptions) {
    const sortedOptions = Array.isArray(routeOptions)
      ? [...routeOptions].sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }))
      : [];
    const newRouteIds = new Set(sortedOptions.map((route) => route.id));
    this.routeOptions = sortedOptions;
    this.state.routes = new Set(
      [...this.state.routes].filter((routeId) => newRouteIds.has(routeId))
    );
    if (this.state.routes.size === 0) {
      sortedOptions.forEach((route) => this.state.routes.add(route.id));
    }
    this._renderRoutes();
    this._emitChange();
  }

  _cacheElements() {
    if (!this._container) return;
    this._elements = {
      sidebar: this._container.querySelector('#trip-ui-sidebar'),
      dateInput: this._container.querySelector('#trip-ui-date'),
      dateLabel: this._container.querySelector('#trip-ui-date-label'),
      timeInput: this._container.querySelector('#trip-ui-time'),
      timeLabel: this._container.querySelector('#trip-ui-time-label'),
      currentTimeLabel: this._container.querySelector('#trip-ui-current-time'),
      speedInput: this._container.querySelector('#trip-ui-speed'),
      speedLabel: this._container.querySelector('#trip-ui-speed-label'),
      trailInput: this._container.querySelector('#trip-ui-trail'),
      trailLabel: this._container.querySelector('#trip-ui-trail-label'),
      buildingsInput: this._container.querySelector('#trip-ui-buildings'),
      toggleButton: this._container.querySelector('#trip-ui-toggle'),
      selectAllBtn: this._container.querySelector('#trip-ui-route-select-all'),
      selectNoneBtn: this._container.querySelector('#trip-ui-route-select-none'),
      routeList: this._container.querySelector('#trip-ui-route-list')
    };
  }

  _renderRoutes() {
    const routeList = this._elements.routeList;
    if (!routeList) return;
    this._routeList = routeList;

    const newRouteIds = new Set(this.routeOptions.map((route) => route.id));
    for (const [routeId, item] of this._routeItems) {
      if (!newRouteIds.has(routeId)) {
        item.label.remove();
        this._routeItems.delete(routeId);
      }
    }

    let currentNode = routeList.firstChild;
    for (const route of this.routeOptions) {
      let item = this._routeItems.get(route.id);
      if (!item) {
        item = this._createRouteItem(route);
        this._routeItems.set(route.id, item);
      } else {
        this._updateRouteItem(item, route);
      }

      if (currentNode !== item.label) {
        routeList.insertBefore(item.label, currentNode);
      }
      currentNode = item.label.nextSibling;
    }
  }

  _createRouteItem(route) {
    const label = document.createElement('label');
    label.className = 'trip-ui-route-item';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = route.id;
    checkbox.checked = this.state.routes.has(route.id);

    const bullet = document.createElement('span');
    bullet.className = 'trip-ui-route-bullet';
    bullet.style.background = this._rgbArrayToCss(route.color);

    const name = document.createElement('span');
    name.className = 'trip-ui-route-name';
    const strong = document.createElement('b');
    strong.textContent = route.shortName;
    const textNode = document.createTextNode(`: ${route.longName}`);
    name.append(strong, textNode);
    name.title = `${route.shortName}: ${route.longName}`;

    label.append(checkbox, bullet, name);
    label.addEventListener('mouseenter', () => {
      this.onHoverRoute([route.id]);
    });
    label.addEventListener('mouseleave', () => {
      this.onLeaveRoute();
    });

    return { label, checkbox, bullet, name, strong, textNode };
  }

  _updateRouteItem(item, route) {
    item.checkbox.checked = this.state.routes.has(route.id);
    item.bullet.style.background = this._rgbArrayToCss(route.color);
    item.strong.textContent = route.shortName;
    item.textNode.nodeValue = `: ${route.longName}`;
    item.name.title = `${route.shortName}: ${route.longName}`;
  }

  _bindEvents() {
    const dateInput = this._elements.dateInput;
    const timeInput = this._elements.timeInput;
    const speedInput = this._elements.speedInput;
    const trailInput = this._elements.trailInput;
    const buildingsInput = this._elements.buildingsInput;
    const selectAllBtn = this._elements.selectAllBtn;
    const selectNoneBtn = this._elements.selectNoneBtn;

    if (dateInput) {
      dateInput.addEventListener('change', (event) => {
        this.state.date = event.target.value;
        this._updateDisplayedDateLabel(this.state.time);
        this._emitChange({ date: this.state.date }, { immediate: true });
      });
    }

    if (timeInput) {
      timeInput.addEventListener('input', (event) => {
        this.state.time = Number(event.target.value);
        const formattedTime = this._formatTime(this.state.time);
        this._setLabel(this._elements.timeLabel, formattedTime);
        this._setLabel(this._elements.currentTimeLabel, this._formatCurrentTimeLabel(formattedTime));
        this._updateDisplayedDateLabel(this.state.time);
        this._emitChange({ time: this.state.time });
      });
    }

    if (speedInput) {
      speedInput.addEventListener('input', (event) => {
        this.state.speed = Number(event.target.value);
        this._setLabel(this._elements.speedLabel, this._formatSpeedLabel(this.state.speed));
        this._emitChange({ speed: this.state.speed });
      });
    }

    if (trailInput) {
      trailInput.addEventListener('input', (event) => {
        this.state.trailLength = Number(event.target.value);
        this._setLabel(this._elements.trailLabel, this._formatTrailLabel(this.state.trailLength));
        this._emitChange({ trailLength: this.state.trailLength });
      });
    }

    if (buildingsInput) {
      buildingsInput.addEventListener('change', (event) => {
        this.state.showBuildings = event.target.checked;
        this._emitChange({ showBuildings: this.state.showBuildings }, { immediate: true });
      });
    }

    const toggleButton = this._elements.toggleButton;
    const sidebar = this._elements.sidebar;
    if (toggleButton) {
      toggleButton.addEventListener('click', () => {
        this.state.open = !this.state.open;
        if (sidebar) {
          sidebar.classList.toggle('collapsed', !this.state.open);
        }
        toggleButton.setAttribute('aria-expanded', this.state.open);
        toggleButton.textContent = this.state.open ? this.l10n.toggleClose : this.l10n.toggleMenu;
      });
    }

    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', () => this._selectAllRoutes());
    }

    if (selectNoneBtn) {
      selectNoneBtn.addEventListener('click', () => this._selectNoneRoutes());
    }

    const routeList = this._elements.routeList;
    if (routeList) {
      routeList.addEventListener('change', (event) => {
        const checkbox = event.target;
        if (checkbox && checkbox.matches('input[type="checkbox"]')) {
          this._updateRoutes();
        }
      });
    }

    this._renderRoutes();
  }

  _updateRoutes() {
    const selected = new Set();
    const routeList = this._elements.routeList;
    if (routeList) {
      routeList.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
        if (checkbox.checked) selected.add(checkbox.value);
      });
    }
    this.state.routes = selected;
    this._emitChange({ routeIds: selected, routes: stableSetArray(selected) }, { immediate: true });
  }

  _selectAllRoutes() {
    const routeList = this._elements.routeList;
    if (routeList) {
      routeList.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
        checkbox.checked = true;
      });
    }
    this._updateRoutes();
  }

  _selectNoneRoutes() {
    const routeList = this._elements.routeList;
    if (routeList) {
      routeList.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
        checkbox.checked = false;
      });
    }
    this._updateRoutes();
  }

  _setLabel(target, text) {
    const el = typeof target === 'string' ? this._container.querySelector(target) : target;
    if (el) el.textContent = text;
  }

  _getDisplayDate(seconds) {
    const baseDateValue = this._elements?.dateInput?.value || this.state.date;
    const baseDate = parseYmdValue(baseDateValue);
    if (!baseDate) return String(baseDateValue || this.state.date || '');

    const rolloverDays = Math.floor(Math.max(0, seconds) / 86400);
    const displayDate = new Date(baseDate);
    if (rolloverDays > 0) {
      displayDate.setDate(displayDate.getDate() + rolloverDays);
    }
    return toDateInputValue(displayDate);
  }

  _formatTime(seconds) {
    const normalizedSeconds = Math.max(0, seconds % 86400);
    return formatSeconds(normalizedSeconds, { includeSeconds: false });
  }

  _updateDisplayedDateLabel(seconds) {
    const dateLabel = this._elements?.dateLabel;
    if (dateLabel) {
      dateLabel.textContent = this._getDisplayDate(seconds);
    }
  }

  setCurrentTime(seconds) {
    this.state.time = seconds;
    const displaySeconds = Math.max(0, seconds % 86400);
    const formattedTime = this._formatTime(seconds);
    const timeLabel = this._elements.timeLabel;
    const watchLabel = this._elements.currentTimeLabel;
    const timeInput = this._elements.timeInput;
    if (timeLabel) timeLabel.textContent = formattedTime;
    if (watchLabel) watchLabel.textContent = this._formatCurrentTimeLabel(formattedTime);
    if (timeInput) timeInput.value = displaySeconds;
    this._updateDisplayedDateLabel(seconds);
  }

  _rgbArrayToCss(color) {
    if (!Array.isArray(color) || color.length < 3) return 'rgb(128,128,128)';
    const [r, g, b] = color;
    return `rgb(${r},${g},${b})`;
  }

  _flushPendingChange() {
    if (this._pendingChangeTimeout) {
      clearTimeout(this._pendingChangeTimeout);
      this._pendingChangeTimeout = null;
      this._pendingChangePayload = null;
    }
  }

  _emitChange(payload = {}, { immediate = false } = {}) {
    const event = {
      ...payload,
      showBuildings: payload.showBuildings !== undefined ? payload.showBuildings : this.state.showBuildings
    };

    if (immediate) {
      this._flushPendingChange();
      this.onChange(event);
      return;
    }

    if (this._changeThrottle.tryConsume()) {
      this._flushPendingChange();
      this.onChange(event);
      return;
    }

    this._pendingChangePayload = event;
    if (!this._pendingChangeTimeout) {
      this._pendingChangeTimeout = setTimeout(() => {
        this._pendingChangeTimeout = null;
        const pending = this._pendingChangePayload;
        this._pendingChangePayload = null;
        if (pending) {
          this.onChange(pending);
        }
      }, this._pendingChangeDelay);
    }
  }
}
