"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLanguage } from "@/i18n/LanguageProvider";
import {
  fetchSearchSuggestions,
  retrieveSearchResult,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MIN_QUERY_LENGTH,
  type SearchSuggestion,
} from "@/lib/mapboxSearch";
import type { SearchedLocation } from "./MapView";

interface SearchBarProps {
  onSelectLocation: (location: SearchedLocation) => void;
  onClear: () => void;
}

function newSessionToken(): string {
  return crypto.randomUUID();
}

/** Address/ZIP/neighborhood/city search bar (Phase 4c Part 1) — Mapbox
 * Search Box API suggest-as-you-type, restricted to the five-county metro
 * (see src/lib/mapboxSearch.ts). Picking a suggestion (click, or Enter on
 * the highlighted one) retrieves its coordinates and hands them to
 * MapView via onSelectLocation, which flies there and drops a marker;
 * point-in-tract selection is a later phase. */
export default function SearchBar({ onSelectLocation, onClear }: SearchBarProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const sessionTokenRef = useRef(newSessionToken());
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set right before setQuery(suggestion.name) in selectSuggestion — without
  // this, that setQuery would still change `query`, re-running the effect
  // below and re-fetching/re-opening the dropdown a couple hundred ms after
  // the user already picked a result.
  const skipNextFetchRef = useRef(false);

  const accessToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

  const queryTooShort = query.trim().length < SEARCH_MIN_QUERY_LENGTH;

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }

    // No fetch for a too-short query — `queryTooShort` also gates the
    // dropdown's visibility at render time below, so any suggestions left
    // over from a longer query simply won't be shown; nothing needs
    // clearing here.
    if (!accessToken || queryTooShort) return;

    debounceRef.current = setTimeout(() => {
      fetchSearchSuggestions(query, sessionTokenRef.current, accessToken)
        .then((results) => {
          setSuggestions(results);
          setOpen(results.length > 0);
          setHighlightedIndex(-1);
        })
        .catch((err) => {
          console.error("Search suggest failed:", err);
          setSuggestions([]);
          setOpen(false);
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, accessToken, queryTooShort]);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  async function selectSuggestion(suggestion: SearchSuggestion) {
    if (!accessToken) return;
    // Closes immediately on click/Enter, not after the network round-trip
    // — `suggestions` is deliberately left populated (not cleared) so
    // clicking back into the input reopens the same list via onFocus below,
    // without needing to re-fetch.
    setOpen(false);
    try {
      const result = await retrieveSearchResult(suggestion.mapboxId, sessionTokenRef.current, accessToken);
      if (result) {
        skipNextFetchRef.current = true;
        setQuery(suggestion.name);
        onSelectLocation({
          id: crypto.randomUUID(),
          longitude: result.longitude,
          latitude: result.latitude,
        });
      }
    } catch (err) {
      console.error("Search retrieve failed:", err);
    } finally {
      // A completed selection ends this search session — the next
      // keystroke starts a new one, per Mapbox's session-billing model.
      sessionTokenRef.current = newSessionToken();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!open || suggestions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const index = highlightedIndex >= 0 ? highlightedIndex : 0;
      void selectSuggestion(suggestions[index]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  function handleClear() {
    setQuery("");
    setSuggestions([]);
    setOpen(false);
    setHighlightedIndex(-1);
    sessionTokenRef.current = newSessionToken();
    onClear();
  }

  return (
    <div ref={containerRef} className="relative w-full max-w-xs">
      <div className="flex items-center rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 focus-within:border-sky-500">
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          placeholder={t("search.placeholder")}
          className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
          aria-label={t("search.placeholder")}
          aria-autocomplete="list"
          aria-expanded={open && !queryTooShort}
          aria-controls="search-bar-suggestions"
          role="combobox"
        />
        {query && (
          <button
            type="button"
            onClick={handleClear}
            aria-label={t("search.clear")}
            className="ml-2 shrink-0 text-lg leading-none text-slate-400 hover:text-slate-200"
          >
            ×
          </button>
        )}
      </div>
      {open && !queryTooShort && suggestions.length > 0 && (
        <ul
          id="search-bar-suggestions"
          role="listbox"
          className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-slate-700 bg-slate-800 shadow-lg"
        >
          {suggestions.map((suggestion, index) => (
            <li key={suggestion.mapboxId} role="option" aria-selected={index === highlightedIndex}>
              <button
                type="button"
                onClick={() => void selectSuggestion(suggestion)}
                onMouseEnter={() => setHighlightedIndex(index)}
                className={`block w-full px-3 py-2 text-left ${
                  index === highlightedIndex ? "bg-slate-700" : ""
                }`}
              >
                <span className="block text-sm text-slate-100">{suggestion.name}</span>
                <span className="block text-xs text-slate-400">{suggestion.placeFormatted}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
