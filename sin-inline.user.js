// ==UserScript==
// @name         KM Acompanhamento
// @namespace    http://tampermonkey.net/
// @version      1.0.25
// @author       Ysrael Xavier
// @description  Exibe o KM Acompanhamento inline, agiliza o preenchimento UNSPSC e organiza a classificação NCM no Klassmatt.
// @downloadURL  https://ysraestudos.github.io/Acompanhamento/releases/1.0.25/sin-inline.user.js
// @updateURL    https://ysraestudos.github.io/Acompanhamento/sin-inline.meta.js
// @match        https://*.klassmatt.com.br/*SIN_Item_Edita.aspx*
// @match        https://*.klassmatt.com.br/*ITEM_Edita.aspx*
// @match        https://klassmatt.com.br/*SIN_Item_Edita.aspx*
// @match        https://klassmatt.com.br/*ITEM_Edita.aspx*
// @connect      *.klassmatt.com.br
// @connect      klassmatt.com.br
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @run-at       document-end
// ==/UserScript==

(function() {
	"use strict";
	var HTTP_ERROR_CODES = {
		HTTP_STATUS: "HTTP_STATUS",
		CONTENT_TYPE: "CONTENT_TYPE",
		ORIGIN_BLOCKED: "ORIGIN_BLOCKED",
		NETWORK: "NETWORK",
		TIMEOUT: "TIMEOUT",
		ABORTED: "ABORTED",
		UNKNOWN: "UNKNOWN"
	};
	var HttpRequestError = class extends Error {
		code;
		status;
		contentType;
		origin;
		constructor(code, message, options = {}) {
			super(message, { cause: options.cause });
			this.name = options.name || "HttpRequestError";
			this.code = code;
			this.status = options.status;
			this.contentType = options.contentType;
			this.origin = options.origin;
			Object.setPrototypeOf(this, new.target.prototype);
		}
	};
	function hasProperty(value, property) {
		return typeof value === "object" && value !== null && property in value;
	}
	function getHttpErrorCode(error) {
		if (!hasProperty(error, "code")) return void 0;
		const code = error.code;
		return typeof code === "string" && Object.values(HTTP_ERROR_CODES).includes(code) ? code : void 0;
	}
	function getHttpErrorStatus(error) {
		if (!hasProperty(error, "status")) return void 0;
		return typeof error.status === "number" ? error.status : void 0;
	}
	function getHttpErrorName(error) {
		if (!hasProperty(error, "name")) return void 0;
		return typeof error.name === "string" ? error.name : void 0;
	}
	function isAbortError(error) {
		return getHttpErrorName(error) === "AbortError";
	}
	function createUnknownHttpError(cause) {
		return new HttpRequestError(HTTP_ERROR_CODES.UNKNOWN, "Falha ao buscar ou interpretar o histórico.", { cause });
	}
	var HTTP_TIMEOUT_MS = 3e4;
	function extractCharsetContentType(contentType = "") {
		const match = contentType.match(/charset\s*=\s*["']?([^;"'\s]+)/i);
		return match?.[1] ? match[1].trim().toLowerCase() : "";
	}
	function extractCharsetMeta(bytes) {
		try {
			const head = bytes.slice(0, 8192);
			const ascii = new TextDecoder("ascii").decode(head);
			const charsetMeta = ascii.match(/<meta[^>]*charset=["']?\s*([a-z0-9._-]+)/i);
			if (charsetMeta?.[1]) return charsetMeta[1].trim().toLowerCase();
			const equivMeta = ascii.match(/<meta[^>]*http-equiv=["']content-type["'][^>]*content=["'][^"']*charset=([a-z0-9._-]+)/i);
			if (equivMeta?.[1]) return equivMeta[1].trim().toLowerCase();
		} catch {}
		return "";
	}
	function normalizeCharsetLabel(charset = "") {
		const value = charset.toLowerCase();
		if (!value) return "";
		if (value === "latin1") return "iso-8859-1";
		if (value === "cp1252" || value === "windows1252") return "windows-1252";
		return value;
	}
	function isSupportedCharset(charset) {
		try {
			return Boolean(new TextDecoder(charset));
		} catch {
			return false;
		}
	}
	function decodedTextScore(value = "") {
		const invalid = (value.match(/\uFFFD/g) || []).length;
		const mojibake = (value.match(/Ã[\u0080-¿]|Â[\u0080-¿]|â€/g) || []).length;
		return invalid * 10 + mojibake;
	}
	function decodeWithCharset(bytes, charset) {
		try {
			const text = new TextDecoder(charset, { fatal: false }).decode(bytes);
			return {
				text,
				score: decodedTextScore(text)
			};
		} catch {
			return null;
		}
	}
	function decodeStrictUtf8(bytes) {
		try {
			return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			return null;
		}
	}
	function decodeHttpText(buffer, contentType = "") {
		const bytes = new Uint8Array(buffer);
		const headerCharset = normalizeCharsetLabel(extractCharsetContentType(contentType));
		const metaCharset = normalizeCharsetLabel(extractCharsetMeta(bytes));
		const [primaryCharset = "utf-8", ...fallbacks] = Array.from(new Set([
			headerCharset,
			metaCharset,
			"utf-8",
			"windows-1252",
			"iso-8859-1"
		].filter((charset) => charset && isSupportedCharset(charset))));
		if (primaryCharset === "utf-8") {
			const strict = decodeStrictUtf8(bytes);
			if (strict !== null) return strict;
		}
		const primary = decodeWithCharset(bytes, primaryCharset);
		if (!primary) return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
		if (primary.score === 0 || fallbacks.length === 0) return primary.text;
		let bestText = primary.text;
		let bestScore = primary.score;
		for (const charset of fallbacks) {
			const decoded = decodeWithCharset(bytes, charset);
			if (!decoded) continue;
			if (decoded.score < bestScore) {
				bestScore = decoded.score;
				bestText = decoded.text;
			}
			if (bestScore === 0) break;
		}
		return bestText || new TextDecoder("utf-8", { fatal: false }).decode(bytes);
	}
	function detectKlassmattErrorPage(doc) {
		const formAction = doc.querySelector("form")?.getAttribute("action") || "";
		if (/Erro\.aspx/i.test(formAction)) {
			const descriptionText = doc.querySelector("#DivDescricao")?.textContent?.trim() || null;
			const idMatch = descriptionText?.match(/\bID:\s*(\S+)/i);
			return {
				isError: true,
				errorMessage: descriptionText ? descriptionText.slice(0, 500) : "Página de erro do Klassmatt.",
				errorId: idMatch?.[1] || null
			};
		}
		const errorDiv = doc.querySelector(".d-error");
		if (errorDiv) {
			const text = errorDiv.textContent || "";
			if (/ACESSO\s+N[ÃA]O\s+AUTORIZADO|exce[çc][ãa]o\s+durante|exception/i.test(text)) return {
				isError: true,
				errorMessage: text.trim().slice(0, 500),
				errorId: null
			};
		}
		return {
			isError: false,
			errorMessage: null,
			errorId: null
		};
	}
	function isHtmlContentType(contentType) {
		if (!contentType) return true;
		return /text\/html|application\/xhtml/i.test(contentType);
	}
	function resolveAbsoluteUrl(rawUrl, fallbackUrl) {
		return new URL(rawUrl || fallbackUrl, fallbackUrl);
	}
	function createAbortError() {
		return new HttpRequestError(HTTP_ERROR_CODES.ABORTED, "The operation was aborted.", { name: "AbortError" });
	}
	function createTimeoutError() {
		return new HttpRequestError(HTTP_ERROR_CODES.TIMEOUT, "Timeout ao carregar o histórico.", { name: "TimeoutError" });
	}
	function createNetworkError(cause) {
		return new HttpRequestError(HTTP_ERROR_CODES.NETWORK, "Falha de conexão com o servidor.", { cause });
	}
	function parseTampermonkeyHeaders(rawHeaders = "") {
		const headers = new Headers();
		for (const line of rawHeaders.split(/\r?\n/)) {
			const separator = line.indexOf(":");
			if (separator <= 0) continue;
			headers.append(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
		}
		return headers;
	}
	function fetchWithTampermonkey(requestedUrl, signal) {
		if (signal?.aborted) return Promise.reject(signal.reason ?? createAbortError());
		if (typeof GM_xmlhttpRequest !== "function") return Promise.reject(createNetworkError());
		return new Promise((resolve, reject) => {
			let settled = false;
			let request = null;
			const cleanup = () => {
				signal?.removeEventListener("abort", handleAbort);
			};
			const settle = (callback) => {
				if (settled) return;
				settled = true;
				cleanup();
				callback();
			};
			function handleAbort() {
				if (settled) return;
				request?.abort();
				settle(() => reject(signal?.reason ?? createAbortError()));
			}
			signal?.addEventListener("abort", handleAbort, { once: true });
			try {
				request = GM_xmlhttpRequest({
					method: "GET",
					url: requestedUrl.toString(),
					responseType: "arraybuffer",
					timeout: HTTP_TIMEOUT_MS,
					onload: (response) => {
						settle(() => {
							try {
								const responseUrl = response.finalUrl || requestedUrl.toString();
								resolve({
									response: new Response(response.response, {
										status: response.status,
										headers: parseTampermonkeyHeaders(response.responseHeaders)
									}),
									responseUrl,
									wasRedirected: responseUrl !== requestedUrl.toString()
								});
							} catch (error) {
								reject(error);
							}
						});
					},
					onerror: () => settle(() => reject(createNetworkError())),
					ontimeout: () => settle(() => reject(createTimeoutError())),
					onabort: () => settle(() => reject(createAbortError()))
				});
				if (signal?.aborted) handleAbort();
			} catch (error) {
				settle(() => reject(error instanceof TypeError ? createNetworkError(error) : error));
			}
		});
	}
	async function fetchResponse(requestedUrl, signal) {
		try {
			const response = await fetch(requestedUrl.toString(), {
				credentials: "include",
				cache: "no-store",
				signal
			});
			return {
				response,
				responseUrl: response.url || requestedUrl.toString(),
				wasRedirected: response.redirected
			};
		} catch (error) {
			if (signal?.aborted) throw signal.reason;
			if (isAbortError(error)) throw error;
			if (!(error instanceof TypeError)) throw error;
			const pageOrigin = new URL(window.location.href).origin;
			if (requestedUrl.origin !== pageOrigin) throw createNetworkError(error);
			return fetchWithTampermonkey(requestedUrl, signal);
		}
	}
	async function readHtml(requestedUrl, signal) {
		try {
			const transport = await fetchResponse(requestedUrl, signal);
			const response = transport.response;
			if (!response.ok) throw new HttpRequestError(HTTP_ERROR_CODES.HTTP_STATUS, `Falha HTTP ${response.status}`, { status: response.status });
			const contentType = response.headers.get("content-type") || "";
			if (!isHtmlContentType(contentType)) throw new HttpRequestError(HTTP_ERROR_CODES.CONTENT_TYPE, `Response inesperado: content-type ${contentType || "vazio"}`, { contentType });
			const responseUrl = resolveAbsoluteUrl(transport.responseUrl || requestedUrl.toString(), requestedUrl.toString());
			if (responseUrl.origin !== requestedUrl.origin) throw new HttpRequestError(HTTP_ERROR_CODES.ORIGIN_BLOCKED, "Redirecionamento bloqueado para origem inesperada.", { origin: responseUrl.origin });
			return {
				html: decodeHttpText(await response.arrayBuffer(), contentType),
				responseUrl: responseUrl.toString(),
				wasRedirected: transport.wasRedirected || responseUrl.toString() !== requestedUrl.toString(),
				contentType
			};
		} catch (error) {
			if (isAbortError(error)) throw error;
			if (error instanceof TypeError) throw createNetworkError(error);
			throw error instanceof Error ? error : createUnknownHttpError(error);
		}
	}
	async function fetchHtml(url, signal) {
		if (signal?.aborted) throw createAbortError();
		const requestedUrl = resolveAbsoluteUrl(url, window.location.href);
		const controller = new AbortController();
		let rejectDeadline;
		const deadline = new Promise((_, reject) => {
			rejectDeadline = reject;
		});
		const cancel = (error) => {
			if (controller.signal.aborted) return;
			rejectDeadline(error);
			controller.abort(error);
		};
		const handleAbort = () => cancel(createAbortError());
		const timeout = window.setTimeout(() => cancel(createTimeoutError()), HTTP_TIMEOUT_MS);
		signal?.addEventListener("abort", handleAbort, { once: true });
		try {
			return await Promise.race([readHtml(requestedUrl, controller.signal), deadline]);
		} finally {
			window.clearTimeout(timeout);
			signal?.removeEventListener("abort", handleAbort);
		}
	}
	function normalizeSpaces(value) {
		return String(value ?? "").replace(/\s+/g, " ").trim();
	}
	function stripDiacritics(value) {
		return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
	}
	function normalizeTextNoAccent(value) {
		return normalizeSpaces(stripDiacritics(value)).toLowerCase();
	}
	function splitTrailingChars(value, chars) {
		let end = value.length;
		while (end > 0 && chars.includes(value[end - 1])) end--;
		return [value.slice(0, end), value.slice(end)];
	}
	function getSearchParamInsensitive(url, name) {
		const expected = name.toLowerCase();
		for (const [key, value] of url.searchParams) if (key.toLowerCase() === expected) return normalizeSpaces(value) || null;
		return null;
	}
	function buildFingerprint(url, source, id, somenteLeitura, k) {
		return [
			url.origin.toLowerCase(),
			url.pathname.toLowerCase(),
			source || "sem-source",
			id || "sem-id",
			somenteLeitura || "sem-somente-leitura",
			k || "sem-k"
		].join("|");
	}
	function maskSecurityToken(token) {
		if (!token) return null;
		return "[redacted]";
	}
	function extractHistoryIdentityFromUrl(rawUrl, baseUrl = window.location.href) {
		const input = String(rawUrl ?? "").trim();
		if (!input) return null;
		try {
			const base = new URL(baseUrl, window.location.href);
			const absolute = new URL(input, base);
			if (!/\/Historico\.aspx$/i.test(absolute.pathname)) return null;
			if (absolute.origin !== base.origin) return null;
			const source = getSearchParamInsensitive(absolute, "source");
			const id = getSearchParamInsensitive(absolute, "Id");
			const somenteLeitura = getSearchParamInsensitive(absolute, "SomenteLeitura");
			const k = getSearchParamInsensitive(absolute, "k");
			return {
				absoluteUrl: absolute.toString(),
				origin: absolute.origin,
				pathname: absolute.pathname,
				source,
				id,
				somenteLeitura,
				k,
				fingerprint: buildFingerprint(absolute, source, id, somenteLeitura, k)
			};
		} catch {
			return null;
		}
	}
	function extractHistoryIdentityFromDocument(doc, baseUrl = window.location.href) {
		for (const form of doc.querySelectorAll("form[action]")) {
			const identity = extractHistoryIdentityFromUrl(form.getAttribute("action"), baseUrl);
			if (identity) return identity;
		}
		return null;
	}
	function formatHistoryIdentity(identity) {
		if (!identity) return "sem-identidade";
		return [
			identity.source ? `source=${identity.source}` : null,
			identity.id ? `Id=${identity.id}` : null,
			identity.somenteLeitura ? `SomenteLeitura=${identity.somenteLeitura}` : null,
			identity.k ? `k=${maskSecurityToken(identity.k)}` : null
		].filter(Boolean).join(", ") || identity.absoluteUrl;
	}
	function validateHistoryIdentity(expected, actual) {
		const reasons = [];
		if (!expected) {
			reasons.push("O contexto atual não expõe um link nativo confiável para o acompanhamento.");
			return {
				isValid: false,
				reasons
			};
		}
		if (!actual) {
			reasons.push("A resposta do histórico não trouxe um form[action] validável para conferência.");
			return {
				isValid: false,
				reasons
			};
		}
		if (expected.pathname.toLowerCase() !== actual.pathname.toLowerCase()) reasons.push(`Caminho inesperado no retorno: esperado ${expected.pathname}, recebido ${actual.pathname}.`);
		if (expected.origin.toLowerCase() !== actual.origin.toLowerCase()) reasons.push(`Origem divergente: esperado ${expected.origin}, recebido ${actual.origin}.`);
		if (!actual.id) reasons.push("A resposta do histórico não informa o Id da SIN no form[action].");
		else if (!expected.id) reasons.push("O link nativo do acompanhamento não informa o Id da SIN.");
		else if (expected.id !== actual.id) reasons.push(`Id divergente: esperado ${expected.id}, recebido ${actual.id}.`);
		if (expected.source && !actual.source) reasons.push(`A resposta do histórico não informa source=${expected.source}.`);
		else if (expected.source && actual.source && expected.source.toLowerCase() !== actual.source.toLowerCase()) reasons.push(`Source divergente: esperado ${expected.source}, recebido ${actual.source}.`);
		if (expected.somenteLeitura && !actual.somenteLeitura) reasons.push(`A resposta do histórico não informa SomenteLeitura=${expected.somenteLeitura}.`);
		else if (expected.somenteLeitura && actual.somenteLeitura && expected.somenteLeitura !== actual.somenteLeitura) reasons.push(`SomenteLeitura divergente: esperado ${expected.somenteLeitura}, recebido ${actual.somenteLeitura}.`);
		if (expected.k && !actual.k) reasons.push("A resposta do histórico perdeu o parâmetro de segurança k.");
		else if (expected.k && actual.k && expected.k !== actual.k) reasons.push("O parâmetro de segurança k retornou diferente do link nativo.");
		return {
			isValid: reasons.length === 0,
			reasons
		};
	}
	function getSafeHistoryUrl(rawUrl) {
		return extractHistoryIdentityFromUrl(rawUrl)?.absoluteUrl || null;
	}
	var VALID_NCM_PREFIXES = [
		"0101",
		"0102",
		"0103",
		"0104",
		"0105",
		"0106",
		"0201",
		"0202",
		"0203",
		"0204",
		"0205",
		"0206",
		"0207",
		"0208",
		"0209",
		"0210",
		"0301",
		"0302",
		"0303",
		"0304",
		"0305",
		"0306",
		"0307",
		"0308",
		"0309",
		"0401",
		"0402",
		"0403",
		"0404",
		"0405",
		"0406",
		"0407",
		"0408",
		"0409",
		"0410",
		"0501",
		"0502",
		"0504",
		"0505",
		"0506",
		"0507",
		"0508",
		"0510",
		"0511",
		"0601",
		"0602",
		"0603",
		"0604",
		"0701",
		"0702",
		"0703",
		"0704",
		"0705",
		"0706",
		"0707",
		"0708",
		"0709",
		"0710",
		"0711",
		"0712",
		"0713",
		"0714",
		"0801",
		"0802",
		"0803",
		"0804",
		"0805",
		"0806",
		"0807",
		"0808",
		"0809",
		"0810",
		"0811",
		"0812",
		"0813",
		"0814",
		"0901",
		"0902",
		"0903",
		"0904",
		"0905",
		"0906",
		"0907",
		"0908",
		"0909",
		"0910",
		"1001",
		"1002",
		"1003",
		"1004",
		"1005",
		"1006",
		"1007",
		"1008",
		"1101",
		"1102",
		"1103",
		"1104",
		"1105",
		"1106",
		"1107",
		"1108",
		"1109",
		"1201",
		"1202",
		"1203",
		"1204",
		"1205",
		"1206",
		"1207",
		"1208",
		"1209",
		"1210",
		"1211",
		"1212",
		"1213",
		"1214",
		"1301",
		"1302",
		"1401",
		"1404",
		"1501",
		"1502",
		"1503",
		"1504",
		"1505",
		"1506",
		"1507",
		"1508",
		"1509",
		"1510",
		"1511",
		"1512",
		"1513",
		"1514",
		"1515",
		"1516",
		"1517",
		"1518",
		"1520",
		"1521",
		"1522",
		"1601",
		"1602",
		"1603",
		"1604",
		"1605",
		"1701",
		"1702",
		"1703",
		"1704",
		"1801",
		"1802",
		"1803",
		"1804",
		"1805",
		"1806",
		"1901",
		"1902",
		"1903",
		"1904",
		"1905",
		"2001",
		"2002",
		"2003",
		"2004",
		"2005",
		"2006",
		"2007",
		"2008",
		"2009",
		"2101",
		"2102",
		"2103",
		"2104",
		"2105",
		"2106",
		"2201",
		"2202",
		"2203",
		"2204",
		"2205",
		"2206",
		"2207",
		"2208",
		"2209",
		"2301",
		"2302",
		"2303",
		"2304",
		"2305",
		"2306",
		"2307",
		"2308",
		"2309",
		"2401",
		"2402",
		"2403",
		"2404",
		"2501",
		"2502",
		"2503",
		"2504",
		"2505",
		"2506",
		"2507",
		"2508",
		"2509",
		"2510",
		"2511",
		"2512",
		"2513",
		"2514",
		"2515",
		"2516",
		"2517",
		"2518",
		"2519",
		"2520",
		"2521",
		"2522",
		"2523",
		"2524",
		"2525",
		"2526",
		"2528",
		"2529",
		"2530",
		"2601",
		"2602",
		"2603",
		"2604",
		"2605",
		"2606",
		"2607",
		"2608",
		"2609",
		"2610",
		"2611",
		"2612",
		"2613",
		"2614",
		"2615",
		"2616",
		"2617",
		"2618",
		"2619",
		"2620",
		"2621",
		"2701",
		"2702",
		"2703",
		"2704",
		"2705",
		"2706",
		"2707",
		"2708",
		"2709",
		"2710",
		"2711",
		"2712",
		"2713",
		"2714",
		"2715",
		"2716",
		"2801",
		"2802",
		"2803",
		"2804",
		"2805",
		"2806",
		"2807",
		"2808",
		"2809",
		"2810",
		"2811",
		"2812",
		"2813",
		"2814",
		"2815",
		"2816",
		"2817",
		"2818",
		"2819",
		"2820",
		"2821",
		"2822",
		"2823",
		"2824",
		"2825",
		"2826",
		"2827",
		"2828",
		"2829",
		"2830",
		"2831",
		"2832",
		"2833",
		"2834",
		"2835",
		"2836",
		"2837",
		"2839",
		"2840",
		"2841",
		"2842",
		"2843",
		"2844",
		"2845",
		"2846",
		"2847",
		"2849",
		"2850",
		"2852",
		"2853",
		"2901",
		"2902",
		"2903",
		"2904",
		"2905",
		"2906",
		"2907",
		"2908",
		"2909",
		"2910",
		"2911",
		"2912",
		"2913",
		"2914",
		"2915",
		"2916",
		"2917",
		"2918",
		"2919",
		"2920",
		"2921",
		"2922",
		"2923",
		"2924",
		"2925",
		"2926",
		"2927",
		"2928",
		"2929",
		"2930",
		"2931",
		"2932",
		"2933",
		"2934",
		"2935",
		"2936",
		"2937",
		"2938",
		"2939",
		"2940",
		"2941",
		"2942",
		"3001",
		"3002",
		"3003",
		"3004",
		"3005",
		"3006",
		"3101",
		"3102",
		"3103",
		"3104",
		"3105",
		"3201",
		"3202",
		"3203",
		"3204",
		"3205",
		"3206",
		"3207",
		"3208",
		"3209",
		"3210",
		"3211",
		"3212",
		"3213",
		"3214",
		"3215",
		"3301",
		"3302",
		"3303",
		"3304",
		"3305",
		"3306",
		"3307",
		"3401",
		"3402",
		"3403",
		"3404",
		"3405",
		"3406",
		"3407",
		"3501",
		"3502",
		"3503",
		"3504",
		"3505",
		"3506",
		"3507",
		"3601",
		"3602",
		"3603",
		"3604",
		"3605",
		"3606",
		"3701",
		"3702",
		"3703",
		"3704",
		"3705",
		"3706",
		"3707",
		"3801",
		"3802",
		"3803",
		"3804",
		"3805",
		"3806",
		"3807",
		"3808",
		"3809",
		"3810",
		"3811",
		"3812",
		"3813",
		"3814",
		"3815",
		"3816",
		"3817",
		"3818",
		"3819",
		"3820",
		"3821",
		"3822",
		"3823",
		"3824",
		"3825",
		"3826",
		"3827",
		"3901",
		"3902",
		"3903",
		"3904",
		"3905",
		"3906",
		"3907",
		"3908",
		"3909",
		"3910",
		"3911",
		"3912",
		"3913",
		"3914",
		"3915",
		"3916",
		"3917",
		"3918",
		"3919",
		"3920",
		"3921",
		"3922",
		"3923",
		"3924",
		"3925",
		"3926",
		"4001",
		"4002",
		"4003",
		"4004",
		"4005",
		"4006",
		"4007",
		"4008",
		"4009",
		"4010",
		"4011",
		"4012",
		"4013",
		"4014",
		"4015",
		"4016",
		"4017",
		"4101",
		"4102",
		"4103",
		"4104",
		"4105",
		"4106",
		"4107",
		"4112",
		"4113",
		"4114",
		"4115",
		"4201",
		"4202",
		"4203",
		"4205",
		"4206",
		"4301",
		"4302",
		"4303",
		"4304",
		"4401",
		"4402",
		"4403",
		"4404",
		"4405",
		"4406",
		"4407",
		"4408",
		"4409",
		"4410",
		"4411",
		"4412",
		"4413",
		"4414",
		"4415",
		"4416",
		"4417",
		"4418",
		"4419",
		"4420",
		"4421",
		"4501",
		"4502",
		"4503",
		"4504",
		"4601",
		"4602",
		"4701",
		"4702",
		"4703",
		"4704",
		"4705",
		"4706",
		"4707",
		"4801",
		"4802",
		"4803",
		"4804",
		"4805",
		"4806",
		"4807",
		"4808",
		"4809",
		"4810",
		"4811",
		"4812",
		"4813",
		"4814",
		"4816",
		"4817",
		"4818",
		"4819",
		"4820",
		"4821",
		"4822",
		"4823",
		"4901",
		"4902",
		"4903",
		"4904",
		"4905",
		"4906",
		"4907",
		"4908",
		"4909",
		"4910",
		"4911",
		"5001",
		"5002",
		"5003",
		"5004",
		"5005",
		"5006",
		"5007",
		"5101",
		"5102",
		"5103",
		"5104",
		"5105",
		"5106",
		"5107",
		"5108",
		"5109",
		"5110",
		"5111",
		"5112",
		"5113",
		"5201",
		"5202",
		"5203",
		"5204",
		"5205",
		"5206",
		"5207",
		"5208",
		"5209",
		"5210",
		"5211",
		"5212",
		"5301",
		"5302",
		"5303",
		"5305",
		"5306",
		"5307",
		"5308",
		"5309",
		"5310",
		"5311",
		"5401",
		"5402",
		"5403",
		"5404",
		"5405",
		"5406",
		"5407",
		"5408",
		"5501",
		"5502",
		"5503",
		"5504",
		"5505",
		"5506",
		"5507",
		"5508",
		"5509",
		"5510",
		"5511",
		"5512",
		"5513",
		"5514",
		"5515",
		"5516",
		"5601",
		"5602",
		"5603",
		"5604",
		"5605",
		"5606",
		"5607",
		"5608",
		"5609",
		"5701",
		"5702",
		"5703",
		"5704",
		"5705",
		"5801",
		"5802",
		"5803",
		"5804",
		"5805",
		"5806",
		"5807",
		"5808",
		"5809",
		"5810",
		"5811",
		"5901",
		"5902",
		"5903",
		"5904",
		"5905",
		"5906",
		"5907",
		"5908",
		"5909",
		"5910",
		"5911",
		"6001",
		"6002",
		"6003",
		"6004",
		"6005",
		"6006",
		"6101",
		"6102",
		"6103",
		"6104",
		"6105",
		"6106",
		"6107",
		"6108",
		"6109",
		"6110",
		"6111",
		"6112",
		"6113",
		"6114",
		"6115",
		"6116",
		"6117",
		"6201",
		"6202",
		"6203",
		"6204",
		"6205",
		"6206",
		"6207",
		"6208",
		"6209",
		"6210",
		"6211",
		"6212",
		"6213",
		"6214",
		"6215",
		"6216",
		"6217",
		"6301",
		"6302",
		"6303",
		"6304",
		"6305",
		"6306",
		"6307",
		"6308",
		"6309",
		"6310",
		"6401",
		"6402",
		"6403",
		"6404",
		"6405",
		"6406",
		"6501",
		"6502",
		"6504",
		"6505",
		"6506",
		"6507",
		"6601",
		"6602",
		"6603",
		"6701",
		"6702",
		"6703",
		"6704",
		"6801",
		"6802",
		"6803",
		"6804",
		"6805",
		"6806",
		"6807",
		"6808",
		"6809",
		"6810",
		"6811",
		"6812",
		"6813",
		"6814",
		"6815",
		"6901",
		"6902",
		"6903",
		"6904",
		"6905",
		"6906",
		"6907",
		"6909",
		"6910",
		"6911",
		"6912",
		"6913",
		"6914",
		"7001",
		"7002",
		"7003",
		"7004",
		"7005",
		"7006",
		"7007",
		"7008",
		"7009",
		"7010",
		"7011",
		"7013",
		"7014",
		"7015",
		"7016",
		"7017",
		"7018",
		"7019",
		"7020",
		"7101",
		"7102",
		"7103",
		"7104",
		"7105",
		"7106",
		"7107",
		"7108",
		"7109",
		"7110",
		"7111",
		"7112",
		"7113",
		"7114",
		"7115",
		"7116",
		"7117",
		"7118",
		"7201",
		"7202",
		"7203",
		"7204",
		"7205",
		"7206",
		"7207",
		"7208",
		"7209",
		"7210",
		"7211",
		"7212",
		"7213",
		"7214",
		"7215",
		"7216",
		"7217",
		"7218",
		"7219",
		"7220",
		"7221",
		"7222",
		"7223",
		"7224",
		"7225",
		"7226",
		"7227",
		"7228",
		"7229",
		"7301",
		"7302",
		"7303",
		"7304",
		"7305",
		"7306",
		"7307",
		"7308",
		"7309",
		"7310",
		"7311",
		"7312",
		"7313",
		"7314",
		"7315",
		"7316",
		"7317",
		"7318",
		"7319",
		"7320",
		"7321",
		"7322",
		"7323",
		"7324",
		"7325",
		"7326",
		"7401",
		"7402",
		"7403",
		"7404",
		"7405",
		"7406",
		"7407",
		"7408",
		"7409",
		"7410",
		"7411",
		"7412",
		"7413",
		"7415",
		"7418",
		"7419",
		"7501",
		"7502",
		"7503",
		"7504",
		"7505",
		"7506",
		"7507",
		"7508",
		"7601",
		"7602",
		"7603",
		"7604",
		"7605",
		"7606",
		"7607",
		"7608",
		"7609",
		"7610",
		"7611",
		"7612",
		"7613",
		"7614",
		"7615",
		"7616",
		"7801",
		"7802",
		"7804",
		"7806",
		"7901",
		"7902",
		"7903",
		"7904",
		"7905",
		"7907",
		"8001",
		"8002",
		"8003",
		"8007",
		"8101",
		"8102",
		"8103",
		"8104",
		"8105",
		"8106",
		"8108",
		"8109",
		"8110",
		"8111",
		"8112",
		"8113",
		"8201",
		"8202",
		"8203",
		"8204",
		"8205",
		"8206",
		"8207",
		"8208",
		"8209",
		"8210",
		"8211",
		"8212",
		"8213",
		"8214",
		"8215",
		"8301",
		"8302",
		"8303",
		"8304",
		"8305",
		"8306",
		"8307",
		"8308",
		"8309",
		"8310",
		"8311",
		"8401",
		"8402",
		"8403",
		"8404",
		"8405",
		"8406",
		"8407",
		"8408",
		"8409",
		"8410",
		"8411",
		"8412",
		"8413",
		"8414",
		"8415",
		"8416",
		"8417",
		"8418",
		"8419",
		"8420",
		"8421",
		"8422",
		"8423",
		"8424",
		"8425",
		"8426",
		"8427",
		"8428",
		"8429",
		"8430",
		"8431",
		"8432",
		"8433",
		"8434",
		"8435",
		"8436",
		"8437",
		"8438",
		"8439",
		"8440",
		"8441",
		"8442",
		"8443",
		"8444",
		"8445",
		"8446",
		"8447",
		"8448",
		"8449",
		"8450",
		"8451",
		"8452",
		"8453",
		"8454",
		"8455",
		"8456",
		"8457",
		"8458",
		"8459",
		"8460",
		"8461",
		"8462",
		"8463",
		"8464",
		"8465",
		"8466",
		"8467",
		"8468",
		"8470",
		"8471",
		"8472",
		"8473",
		"8474",
		"8475",
		"8476",
		"8477",
		"8478",
		"8479",
		"8480",
		"8481",
		"8482",
		"8483",
		"8484",
		"8485",
		"8486",
		"8487",
		"8501",
		"8502",
		"8503",
		"8504",
		"8505",
		"8506",
		"8507",
		"8508",
		"8509",
		"8510",
		"8511",
		"8512",
		"8513",
		"8514",
		"8515",
		"8516",
		"8517",
		"8518",
		"8519",
		"8521",
		"8522",
		"8523",
		"8524",
		"8525",
		"8526",
		"8527",
		"8528",
		"8529",
		"8530",
		"8531",
		"8532",
		"8533",
		"8534",
		"8535",
		"8536",
		"8537",
		"8538",
		"8539",
		"8540",
		"8541",
		"8542",
		"8543",
		"8544",
		"8545",
		"8546",
		"8547",
		"8548",
		"8549",
		"8601",
		"8602",
		"8603",
		"8604",
		"8605",
		"8606",
		"8607",
		"8608",
		"8609",
		"8701",
		"8702",
		"8703",
		"8704",
		"8705",
		"8706",
		"8707",
		"8708",
		"8709",
		"8710",
		"8711",
		"8712",
		"8713",
		"8714",
		"8715",
		"8716",
		"8801",
		"8802",
		"8804",
		"8805",
		"8806",
		"8807",
		"8901",
		"8902",
		"8903",
		"8904",
		"8905",
		"8906",
		"8907",
		"8908",
		"9001",
		"9002",
		"9003",
		"9004",
		"9005",
		"9006",
		"9007",
		"9008",
		"9010",
		"9011",
		"9012",
		"9013",
		"9014",
		"9015",
		"9016",
		"9017",
		"9018",
		"9019",
		"9020",
		"9021",
		"9022",
		"9023",
		"9024",
		"9025",
		"9026",
		"9027",
		"9028",
		"9029",
		"9030",
		"9031",
		"9032",
		"9033",
		"9101",
		"9102",
		"9103",
		"9104",
		"9105",
		"9106",
		"9107",
		"9108",
		"9109",
		"9110",
		"9111",
		"9112",
		"9113",
		"9114",
		"9201",
		"9202",
		"9205",
		"9206",
		"9207",
		"9208",
		"9209",
		"9301",
		"9302",
		"9303",
		"9304",
		"9305",
		"9306",
		"9307",
		"9401",
		"9402",
		"9403",
		"9404",
		"9405",
		"9406",
		"9503",
		"9504",
		"9505",
		"9506",
		"9507",
		"9508",
		"9601",
		"9602",
		"9603",
		"9604",
		"9605",
		"9606",
		"9607",
		"9608",
		"9609",
		"9610",
		"9611",
		"9612",
		"9613",
		"9614",
		"9615",
		"9616",
		"9617",
		"9618",
		"9619",
		"9620",
		"9701",
		"9702",
		"9703",
		"9704",
		"9705",
		"9706"
	];
	var VALID_NBS_PREFIXES = [
		"10101",
		"10102",
		"10103",
		"10104",
		"10105",
		"10106",
		"10107",
		"10201",
		"10202",
		"10203",
		"10204",
		"10205",
		"10301",
		"10302",
		"10303",
		"10304",
		"10401",
		"10402",
		"10403",
		"10404",
		"10405",
		"10501",
		"10502",
		"10503",
		"10504",
		"10505",
		"10506",
		"10601",
		"10602",
		"10603",
		"10604",
		"10605",
		"10606",
		"10607",
		"10608",
		"10609",
		"10701",
		"10702",
		"10703",
		"10801",
		"10802",
		"10803",
		"10901",
		"10902",
		"10903",
		"10904",
		"10905",
		"10906",
		"10907",
		"10908",
		"10909",
		"10910",
		"10911",
		"11001",
		"11002",
		"11101",
		"11102",
		"11103",
		"11104",
		"11105",
		"11106",
		"11107",
		"11108",
		"11109",
		"11110",
		"11201",
		"11202",
		"11203",
		"11301",
		"11302",
		"11303",
		"11304",
		"11401",
		"11402",
		"11403",
		"11404",
		"11405",
		"11406",
		"11407",
		"11408",
		"11409",
		"11410",
		"11411",
		"11412",
		"11413",
		"11414",
		"11415",
		"11501",
		"11502",
		"11503",
		"11504",
		"11505",
		"11506",
		"11507",
		"11508",
		"11509",
		"11510",
		"11701",
		"11702",
		"11703",
		"11704",
		"11705",
		"11706",
		"11801",
		"11802",
		"11803",
		"11804",
		"11805",
		"11806",
		"11901",
		"11902",
		"11903",
		"12001",
		"12002",
		"12003",
		"12101",
		"12201",
		"12202",
		"12203",
		"12204",
		"12205",
		"12301",
		"12302",
		"12303",
		"12304",
		"12401",
		"12402",
		"12403",
		"12404",
		"12405",
		"12406",
		"12407",
		"12501",
		"12502",
		"12503",
		"12504",
		"12505",
		"12506",
		"12507",
		"12508",
		"12601",
		"12602",
		"12603",
		"12604",
		"12605",
		"12606"
	];
	var YELLOW_STYLE_PATTERNS = [
		/\byellow\b/i,
		/#(?:ffff00|ff0)\b/i,
		/rgb\s*\(\s*255(?:\s*,\s*|\s+)255(?:\s*,\s*|\s+)0\s*\)/i,
		/rgba\s*\(\s*255(?:\s*,\s*|\s+)255(?:\s*,\s*|\s+)0\s*[,/]\s*1(?:\.0+)?\s*\)/i,
		/darkreader-[^"' ;]*ffff00/i,
		/#fff7bf\b/i,
		/#e6d665\b/i,
		/#999900\b/i
	];
	var VALID_NCM_PREFIX_SET = new Set(VALID_NCM_PREFIXES);
	var VALID_NBS_PREFIX_SET = new Set(VALID_NBS_PREFIXES);
	function normalizeCodeDigits(value) {
		return value.replace(/\D+/g, "");
	}
	function isValidNcmCandidate(value) {
		const digits = normalizeCodeDigits(value);
		if (digits.length !== 8) return false;
		return VALID_NCM_PREFIX_SET.has(digits.slice(0, 4));
	}
	function isValidNbsCandidate(value) {
		const digits = normalizeCodeDigits(value);
		if (digits.length !== 9) return false;
		if (digits[0] !== "1") return false;
		return VALID_NBS_PREFIX_SET.has(digits.slice(0, 5));
	}
	function hasCaseReferencePrefix(value, index) {
		const before = value.slice(Math.max(0, index - 4), index);
		return /ca\s*#$/i.test(before);
	}
	function detectStage(description) {
		const match = description.match(/Solicita[cç][aã]o enviada para\s(.+)$/i);
		return match?.[1] ? normalizeSpaces(match[1]).toUpperCase() : null;
	}
	function detectAttentionMatches(description, yellowComments) {
		const combined = [description, ...yellowComments].join(" ");
		const normalizedCombined = normalizeTextNoAccent(combined);
		const rawCombined = normalizeSpaces(combined);
		const matches = new Set();
		for (const match of normalizedCombined.matchAll(/\blei\b/g)) matches.add(match[0].toUpperCase());
		for (const match of rawCombined.matchAll(/(ncm|nbs)?\s*(?:[:=.-]\s*)?(\d[\d.\s/-]{6,})/gi)) {
			const [candidate] = splitTrailingChars(match[2], ". /-");
			if (candidate.length < 8) continue;
			const rawCode = normalizeSpaces(candidate);
			const label = normalizeSpaces(match[1] || "").toUpperCase();
			if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawCode)) continue;
			if (!label && !/^(?:\d{8}|\d{4}\.\d{2}\.\d{2})$/.test(rawCode)) continue;
			const codeIndex = match.index === void 0 ? -1 : match.index + match[0].indexOf(match[2]);
			if (!label && codeIndex >= 0 && hasCaseReferencePrefix(rawCombined, codeIndex)) continue;
			if (label === "NBS") {
				if (isValidNbsCandidate(rawCode)) {
					matches.add("NBS");
					matches.add(rawCode);
				}
				continue;
			}
			if (label === "NCM" || !label) {
				if (isValidNcmCandidate(rawCode)) {
					matches.add("NCM");
					matches.add(rawCode);
				}
			}
		}
		return Array.from(matches);
	}
	function dedupeStrings(values) {
		const seen = new Set();
		const output = [];
		for (const value of values) {
			const normalized = normalizeSpaces(value);
			if (!normalized || seen.has(normalized)) continue;
			seen.add(normalized);
			output.push(normalized);
		}
		return output;
	}
	function resolveNearestItemIds(markers, timelineLength) {
		if (timelineLength <= 0) return [];
		const markerByIndex = new Map();
		for (const marker of markers) if (marker.index >= 0 && marker.index < timelineLength) markerByIndex.set(marker.index, marker);
		const nearestLeft = Array(timelineLength);
		let leftMarker;
		for (let index = 0; index < timelineLength; index++) {
			const marker = markerByIndex.get(index);
			if (marker) leftMarker = marker;
			nearestLeft[index] = leftMarker;
		}
		const nearestRight = Array(timelineLength);
		let rightMarker;
		for (let index = timelineLength - 1; index >= 0; index--) {
			const marker = markerByIndex.get(index);
			if (marker) rightMarker = marker;
			nearestRight[index] = rightMarker;
		}
		return Array.from({ length: timelineLength }, (_, index) => {
			const left = nearestLeft[index];
			const right = nearestRight[index];
			if (!left && !right) return [];
			if (!left) return [right.itemId];
			if (!right) return [left.itemId];
			const leftDistance = index - left.index;
			const rightDistance = right.index - index;
			if (leftDistance < rightDistance) return [left.itemId];
			if (rightDistance < leftDistance) return [right.itemId];
			return dedupeStrings([left.itemId, right.itemId]);
		});
	}
	function buildTimelineSummary(timeline) {
		let transitions = 0;
		let yellowEvents = 0;
		for (const event of timeline) {
			if (event.stage) transitions++;
			if (event.yellowComments.length > 0) yellowEvents++;
		}
		return {
			totalEventos: timeline.length,
			totalTransicoes: transitions,
			totalYellowEvents: yellowEvents
		};
	}
	function extractCreatedItemId(event) {
		return normalizeTextNoAccent(event.descricao).match(/\bcriado\s+o\s+item\s+n\W*(\d{3,})\b/i)?.[1] || null;
	}
	function describeDetectedItemIds(itemIds, currentItemId) {
		const others = itemIds.filter((value) => value !== currentItemId);
		if (others.length === 0) return `item ${currentItemId}`;
		if (others.length === 1) return `item ${currentItemId} e ignorar o item ${others[0]}`;
		return `item ${currentItemId} e ignorar os itens ${others.join(", ")}`;
	}
	function scopeTimelineToItem(timeline, currentItemId) {
		const normalizedItemId = normalizeSpaces(currentItemId || "").match(/\d+/)?.[0] || "";
		const baseSummary = buildTimelineSummary(timeline);
		if (!normalizedItemId || timeline.length === 0) return {
			status: "unscoped",
			timeline,
			summary: baseSummary,
			detectedItemIds: []
		};
		const markers = timeline.map((event, index) => {
			const itemId = extractCreatedItemId(event);
			return itemId ? {
				index,
				itemId
			} : null;
		}).filter((value) => Boolean(value));
		const detectedItemIds = dedupeStrings(markers.map((marker) => marker.itemId));
		if (markers.length === 0) return {
			status: "unscoped",
			timeline,
			summary: baseSummary,
			detectedItemIds
		};
		if (markers.filter((marker) => marker.itemId === normalizedItemId).length === 0) return {
			status: "ambiguous",
			timeline,
			summary: baseSummary,
			detectedItemIds,
			diagnostic: `O histórico da SIN menciona outros itens, mas não confirmou o item ${normalizedItemId} com segurança.`
		};
		const nearestItemIdsByIndex = resolveNearestItemIds(markers, timeline.length);
		const bestSegment = timeline.filter((_, index) => {
			const resolvedNearestItemIds = nearestItemIdsByIndex[index] || [];
			if (resolvedNearestItemIds.length !== 1) return false;
			return resolvedNearestItemIds[0] === normalizedItemId;
		});
		if (bestSegment.length === timeline.length) return {
			status: "unscoped",
			timeline,
			summary: baseSummary,
			detectedItemIds
		};
		return {
			status: "filtered",
			timeline: bestSegment,
			summary: buildTimelineSummary(bestSegment),
			detectedItemIds,
			diagnostic: `Histórico da SIN filtrado para ${describeDetectedItemIds(detectedItemIds, normalizedItemId)}.`
		};
	}
	var BACKGROUND_STYLE_PROPERTY = /^(?:background(?:-color|-image)?|--darkreader-inline-bg[\w-]*)$/i;
	function getBackgroundStyleValues(style) {
		const values = [];
		for (const declaration of style.split(";")) {
			const separator = declaration.indexOf(":");
			if (separator <= 0) continue;
			if (BACKGROUND_STYLE_PROPERTY.test(declaration.slice(0, separator).trim())) values.push(declaration.slice(separator + 1));
		}
		return values;
	}
	function getStyleSources(element) {
		return [
			...getBackgroundStyleValues(element.getAttribute("style") || ""),
			element.getAttribute("data-darkreader-inline-bgcolor") || "",
			element.getAttribute("data-darkreader-inline-bg") || "",
			element.getAttribute("data-darkreader-inline-bgimage") || ""
		].map((value) => normalizeSpaces(value)).filter(Boolean);
	}
	function isYellowHighlightElement(element) {
		return getStyleSources(element).some((value) => YELLOW_STYLE_PATTERNS.some((pattern) => pattern.test(value)));
	}
	function isSignificantNode(node) {
		if (!node) return false;
		if (node instanceof HTMLBRElement) return true;
		if (node.nodeType === Node.TEXT_NODE) return Boolean(normalizeSpaces(node.textContent || ""));
		if (node instanceof Element) return Boolean(normalizeSpaces(node.textContent || ""));
		return false;
	}
	function hasContentText(node) {
		if (node instanceof HTMLBRElement) return false;
		if (node.nodeType === Node.TEXT_NODE) return Boolean(normalizeSpaces(node.textContent || ""));
		return node instanceof Element && Boolean(normalizeSpaces(node.textContent || ""));
	}
	function indexNeighbours(nodes) {
		const previous = [];
		let lastSignificant = null;
		for (const node of nodes) {
			previous.push(lastSignificant);
			if (isSignificantNode(node)) lastSignificant = node;
		}
		const next = nodes.map(() => null);
		let upcomingSignificant = null;
		for (let index = nodes.length - 1; index >= 0; index--) {
			next[index] = upcomingSignificant;
			if (isSignificantNode(nodes[index])) upcomingSignificant = nodes[index];
		}
		return {
			previous,
			next,
			firstContentIndex: nodes.findIndex((node) => hasContentText(node))
		};
	}
	function getTopLevelYellowHighlights(root) {
		const highlights = Array.from(root.querySelectorAll("*")).filter((element) => {
			return isYellowHighlightElement(element) && Boolean(normalizeSpaces(element.textContent || ""));
		});
		return highlights.filter((candidate) => {
			return !highlights.some((other) => other !== candidate && other.contains(candidate));
		});
	}
	function resolveYellowNoteContainer(element) {
		const text = normalizeSpaces(element.textContent || "");
		if (!text) return null;
		if (isYellowHighlightElement(element)) return element;
		const nestedHighlights = getTopLevelYellowHighlights(element);
		if (nestedHighlights.length !== 1) return null;
		const nestedText = normalizeSpaces(nestedHighlights[0].textContent || "");
		if (!nestedText || nestedText !== text) return null;
		return element;
	}
	function removeAcceptedNotes(root, acceptedNotes) {
		const unique = Array.from(new Set(acceptedNotes));
		for (const node of unique) node.remove();
		while (root.firstChild instanceof HTMLBRElement) root.firstChild.remove();
		while (root.lastChild instanceof HTMLBRElement) root.lastChild.remove();
	}
	function extractYellowNotes(descriptionEl) {
		if (!descriptionEl) return {
			descricao: "",
			descricaoHtml: "",
			yellowComments: [],
			warnings: ["Evento sem span#lblDescricao; nenhuma descricao foi extraída."],
			anomalyCount: 1
		};
		const clone = descriptionEl.cloneNode(true);
		const nodes = Array.from(clone.childNodes);
		const acceptedNotes = [];
		const yellowComments = [];
		const warnings = [];
		let anomalyCount = 0;
		const neighbours = indexNeighbours(nodes);
		for (let index = 0; index < nodes.length; index++) {
			const node = nodes[index];
			if (!(node instanceof Element) || node instanceof HTMLBRElement) continue;
			const container = resolveYellowNoteContainer(node);
			if (!container) continue;
			const noteText = normalizeSpaces(container.textContent || "");
			if (!noteText) continue;
			const previous = neighbours.previous[index];
			const next = neighbours.next[index];
			const hasBreakBefore = previous instanceof HTMLBRElement;
			const isTail = next === null;
			const hasLead = neighbours.firstContentIndex !== -1 && neighbours.firstContentIndex < index;
			if (hasBreakBefore || isTail && hasLead || previous === null && next === null && !hasLead) {
				acceptedNotes.push(container);
				yellowComments.push(noteText);
				continue;
			}
			warnings.push(`Comentario amarelo ambiguo ignorado: "${noteText.slice(0, 120)}".`);
			anomalyCount++;
		}
		const unmatchedHighlights = getTopLevelYellowHighlights(clone).filter((highlight) => {
			return !acceptedNotes.some((accepted) => accepted === highlight || accepted.contains(highlight));
		});
		if (unmatchedHighlights.length > 0) {
			warnings.push("Foram encontrados destaques com fundo colorido fora do padrão seguro de comentário amarelo.");
			anomalyCount += unmatchedHighlights.length;
		}
		removeAcceptedNotes(clone, acceptedNotes);
		return {
			descricao: normalizeSpaces(clone.textContent ?? ""),
			descricaoHtml: clone.innerHTML.trim(),
			yellowComments: dedupeStrings(yellowComments),
			warnings: dedupeStrings(warnings),
			anomalyCount
		};
	}
	function consolidate(events) {
		const timeline = [];
		for (const event of events) {
			const descricao = normalizeSpaces(event.descricao);
			const yellowComments = Array.isArray(event.yellowComments) ? event.yellowComments.map((item) => normalizeSpaces(item)).filter(Boolean) : [];
			if (!descricao && yellowComments.length === 0) continue;
			const stage = detectStage(descricao);
			const attentionMatches = detectAttentionMatches(descricao, yellowComments);
			timeline.push({
				dia: normalizeSpaces(event.dia),
				hora: normalizeSpaces(event.hora),
				usuario: normalizeSpaces(event.usuario || "") || null,
				descricao,
				descricaoHtml: String(event.descricaoHtml || "").trim(),
				stage,
				yellowComments,
				hasAttentionHighlight: attentionMatches.length > 0,
				attentionMatches
			});
		}
		return {
			timeline,
			summary: buildTimelineSummary(timeline)
		};
	}
	function finalizeParse(doc, build, baseUrl = window.location.href) {
		const base = consolidate(build.events);
		const documentIdentity = extractHistoryIdentityFromDocument(doc, baseUrl);
		const warnings = [...build.warnings];
		let anomalyCount = build.anomalyCount;
		if (!documentIdentity?.id) {
			warnings.push("O histórico retornado não expôs um form[action] confiável com Id da SIN.");
			anomalyCount++;
		}
		return {
			...base,
			warnings: dedupeStrings(warnings),
			confidence: anomalyCount === 0 ? "high" : "low",
			documentIdentity,
			anomalyCount
		};
	}
	function parseHistoryStrictBuild(doc) {
		const events = [];
		const warnings = [];
		let anomalyCount = 0;
		const fieldsets = doc.querySelectorAll("fieldset.hist-fieldset");
		if (fieldsets.length === 0) {
			warnings.push("O documento não contém a estrutura reconhecida fieldset.hist-fieldset.");
			anomalyCount++;
		}
		for (const fieldset of fieldsets) {
			const dia = normalizeSpaces(fieldset.querySelector("legend.hist-legend")?.textContent || "");
			if (!dia) {
				warnings.push("Um fieldset do histórico não possui legend.hist-legend identificável.");
				anomalyCount++;
			}
			let currentUser = null;
			for (const row of fieldset.querySelectorAll(".row")) {
				if (!row.classList.contains("result")) {
					const userLink = row.querySelector("a#hlinkUsuario, a[href*=\"USUARIO_show\"]");
					if (userLink) currentUser = splitTrailingChars(normalizeSpaces(userLink.textContent || ""), "*")[0];
					continue;
				}
				const hour = normalizeSpaces(row.querySelector("span[id=\"lblHora\"]")?.textContent || "");
				const descriptionEl = row.querySelector("span[id=\"lblDescricao\"]");
				if (!hour) {
					warnings.push(`Evento do histórico sem hora identificável em ${dia || "dia desconhecido"}.`);
					anomalyCount++;
				}
				const extracted = extractYellowNotes(descriptionEl instanceof HTMLElement ? descriptionEl : null);
				warnings.push(...extracted.warnings);
				anomalyCount += extracted.anomalyCount;
				if (!descriptionEl) continue;
				events.push({
					dia,
					hora: hour,
					usuario: currentUser,
					descricao: extracted.descricao,
					descricaoHtml: extracted.descricaoHtml,
					yellowComments: extracted.yellowComments
				});
			}
		}
		return {
			events,
			warnings,
			anomalyCount
		};
	}
	function parseHistoryStrict(doc, baseUrl = window.location.href) {
		return finalizeParse(doc, parseHistoryStrictBuild(doc), baseUrl);
	}
	var MAX_HISTORY_CACHE_ENTRIES = 5;
	var HISTORY_CACHE_VALIDITY_MS = 5e3;
	function buildBlockedDiagnostic(title, reasons, expectedIdentity, actualIdentity) {
		return [
			title,
			...reasons,
			expectedIdentity ? `Esperado: ${formatHistoryIdentity(expectedIdentity)}.` : "",
			actualIdentity ? `Retornado: ${formatHistoryIdentity(actualIdentity)}.` : ""
		].filter(Boolean).join(" ");
	}
	function classifyErrorForUser(error) {
		const code = getHttpErrorCode(error);
		const name = getHttpErrorName(error);
		const status = getHttpErrorStatus(error);
		if (code === HTTP_ERROR_CODES.HTTP_STATUS || status !== void 0) {
			if (status === 401 || status === 403) return {
				diagnostic: "O Klassmatt recusou o acesso ao histórico.",
				actionHint: "Recarregue a página (F5) para renovar a sessão."
			};
			if (status !== void 0 && status >= 500 && status <= 599) return {
				diagnostic: "O servidor do Klassmatt retornou um erro interno.",
				actionHint: "Recarregue a página (F5) ou feche e abra o painel novamente quando quiser tentar."
			};
		}
		if (code === HTTP_ERROR_CODES.NETWORK) return {
			diagnostic: "Falha de conexão com o servidor.",
			actionHint: "Verifique sua rede e, depois, reabra o painel ou recarregue a página (F5)."
		};
		if (code === HTTP_ERROR_CODES.TIMEOUT || !code && name === "TimeoutError") return {
			diagnostic: "O servidor demorou demais para responder.",
			actionHint: "Feche e abra o painel novamente para tentar de novo."
		};
		if (code === HTTP_ERROR_CODES.CONTENT_TYPE) return {
			diagnostic: "O servidor retornou um conteúdo inesperado (não HTML).",
			actionHint: "Use o botão Ver inline para abrir uma visualização segura do histórico."
		};
		if (code === HTTP_ERROR_CODES.ORIGIN_BLOCKED) return {
			diagnostic: "O carregamento foi bloqueado porque o servidor tentou responder por uma origem inesperada.",
			actionHint: "Recarregue a página (F5) e confirme se o link nativo do histórico ainda aponta para o Klassmatt."
		};
		return {
			diagnostic: "Falha ao buscar ou interpretar o histórico.",
			actionHint: "Feche e abra o painel novamente para tentar de novo."
		};
	}
	function resolveFailureMode(error) {
		const code = getHttpErrorCode(error);
		const status = getHttpErrorStatus(error);
		if (code === HTTP_ERROR_CODES.ORIGIN_BLOCKED) return "blocked";
		if (status === 401 || status === 403) return "session-error";
		return "iframe";
	}
	function buildBlockedResult(snapshot, details) {
		return {
			...snapshot,
			...details,
			mode: "blocked",
			timeline: []
		};
	}
	function classifyRedirect(fetchResult) {
		const responsePath = new URL(fetchResult.responseUrl, window.location.href).pathname;
		if (!fetchResult.wasRedirected || /\/Historico\.aspx$/i.test(responsePath)) return null;
		return {
			mode: "session-error",
			timeline: [],
			diagnostic: /\/(?:Erro|Login|default)\.aspx$/i.test(responsePath) ? "O Klassmatt redirecionou para uma página de erro ou login." : "O servidor redirecionou para uma página inesperada.",
			actionHint: "A sessão pode ter expirado. Recarregue a página (F5)."
		};
	}
	function classifyErrorPage(doc) {
		const errorCheck = detectKlassmattErrorPage(doc);
		if (!errorCheck.isError) return null;
		return {
			mode: "session-error",
			timeline: [],
			diagnostic: /ACESSO\s+N[ÃA]O\s+AUTORIZADO/i.test(errorCheck.errorMessage || "") ? "Acesso não autorizado ao histórico." : "O Klassmatt retornou uma página de erro.",
			actionHint: "Recarregue a página (F5) ou feche e abra o painel novamente quando quiser tentar de novo."
		};
	}
	function classifyParsedHistory(context, parsed, snapshot) {
		const identityValidation = validateHistoryIdentity(context.historyIdentity, parsed.documentIdentity);
		if (!identityValidation.isValid) return buildBlockedResult(snapshot, {
			diagnostic: buildBlockedDiagnostic("Histórico bloqueado por divergência entre o link nativo e o HTML retornado.", identityValidation.reasons, context.historyIdentity, parsed.documentIdentity || null),
			actionHint: "Use o botão Ver inline para conferir a página nativa.",
			warnings: [...identityValidation.reasons, ...parsed.warnings],
			confidence: "low"
		});
		if (parsed.confidence !== "high") return buildBlockedResult(snapshot, {
			diagnostic: buildBlockedDiagnostic("Histórico bloqueado por baixa confiança do parser estrito.", parsed.warnings, context.historyIdentity, parsed.documentIdentity || null),
			actionHint: "O formato do histórico pode ter mudado. Use o botão Ver inline.",
			warnings: parsed.warnings,
			confidence: parsed.confidence
		});
		const scopedTimeline = context.itemId ? scopeTimelineToItem(parsed.timeline, context.itemId) : null;
		if (scopedTimeline?.status === "ambiguous") return buildBlockedResult(snapshot, {
			diagnostic: scopedTimeline.diagnostic || "O histórico não pode ser associado com segurança ao item atual.",
			actionHint: "Use o botão Ver inline para conferir o histórico completo da SIN.",
			warnings: [...parsed.warnings, scopedTimeline.diagnostic || ""],
			confidence: "low"
		});
		return buildTimelineResult(parsed, scopedTimeline, snapshot);
	}
	function buildTimelineResult(parsed, scopedTimeline, snapshot) {
		const filtered = scopedTimeline?.status === "filtered" ? scopedTimeline : null;
		const timeline = filtered ? filtered.timeline : parsed.timeline;
		const summary = filtered ? filtered.summary : parsed.summary;
		if (timeline.length > 0) return {
			mode: "parsed",
			timeline,
			diagnostic: filtered?.diagnostic,
			...snapshot,
			summary
		};
		return {
			mode: "empty",
			timeline: [],
			diagnostic: "O popup foi carregado, mas não continha eventos reconhecíveis.",
			actionHint: "Use o botão Ver inline para verificar.",
			...snapshot,
			summary
		};
	}
	function classifyHistoryResponse(context, fetchResult) {
		const redirect = classifyRedirect(fetchResult);
		if (redirect) return redirect;
		const doc = new DOMParser().parseFromString(fetchResult.html, "text/html");
		const errorPage = classifyErrorPage(doc);
		if (errorPage) return errorPage;
		const parsed = parseHistoryStrict(doc, fetchResult.responseUrl);
		return classifyParsedHistory(context, parsed, {
			summary: parsed.summary,
			warnings: parsed.warnings,
			confidence: parsed.confidence,
			documentIdentity: parsed.documentIdentity,
			inlineHtml: fetchResult.html,
			inlineBaseUrl: fetchResult.responseUrl
		});
	}
	var HistoryRepository = class {
		cache = new Map();
		inflight = new Map();
		activeFetch = null;
		activeFetchKey = null;
		async get(context, force = false) {
			const historyUrl = getSafeHistoryUrl(context.historyUrl);
			if (!historyUrl) return {
				mode: "blocked",
				timeline: [],
				diagnostic: "O link do histórico aponta para uma origem inesperada ou não confiável.",
				actionHint: "Recarregue a página (F5) e confirme que o link nativo da SIN está correto."
			};
			this.purgeExpiredEntries(Date.now());
			const cacheKey = this.getHistoryCacheKey(context);
			if (force) {
				this.cache.delete(cacheKey);
				this.purgeStaleCacheEntries(context.itemId, cacheKey);
			} else {
				const cached = this.cache.get(cacheKey);
				if (cached && cached.expiresAt > Date.now()) {
					this.cache.delete(cacheKey);
					this.cache.set(cacheKey, cached);
					return cached.result;
				}
				if (cached) this.cache.delete(cacheKey);
				const pending = this.inflight.get(cacheKey);
				if (pending) return pending.task;
			}
			if (this.activeFetch && (force || this.activeFetchKey !== cacheKey)) this.abort();
			const controller = new AbortController();
			this.activeFetch = controller;
			this.activeFetchKey = cacheKey;
			const task = (async () => {
				try {
					const result = classifyHistoryResponse(context, await fetchHtml(historyUrl, controller.signal));
					if (result.mode !== "parsed" && result.mode !== "empty") return result;
					this.setCachedHistory(cacheKey, result);
					this.purgeStaleCacheEntries(context.itemId, cacheKey);
					return result;
				} catch (error) {
					if (isAbortError(error)) throw error;
					const classified = classifyErrorForUser(error);
					return {
						mode: resolveFailureMode(error),
						timeline: [],
						...classified
					};
				} finally {
					if (this.activeFetch === controller) {
						this.activeFetch = null;
						this.activeFetchKey = null;
					}
					if (this.inflight.get(cacheKey)?.controller === controller) this.inflight.delete(cacheKey);
				}
			})();
			this.inflight.set(cacheKey, {
				controller,
				task
			});
			return task;
		}
		abort() {
			if (this.activeFetch) this.activeFetch.abort();
			this.activeFetch = null;
			this.activeFetchKey = null;
		}
		getHistoryCacheKey(context) {
			return [context.itemId || "sem-item", context.historyIdentity?.fingerprint || context.historyUrl || "sem-histórico"].join("|");
		}
		setCachedHistory(cacheKey, result) {
			this.purgeExpiredEntries(Date.now());
			this.cache.delete(cacheKey);
			this.cache.set(cacheKey, {
				result,
				expiresAt: Date.now() + HISTORY_CACHE_VALIDITY_MS
			});
			while (this.cache.size > MAX_HISTORY_CACHE_ENTRIES) {
				const oldestKey = this.cache.keys().next().value;
				if (oldestKey === void 0) break;
				this.cache.delete(oldestKey);
			}
		}
		purgeExpiredEntries(now) {
			for (const [key, entry] of this.cache) if (entry.expiresAt <= now) this.cache.delete(key);
		}
		purgeStaleCacheEntries(itemId, keepKey) {
			if (!itemId) return;
			const prefix = `${itemId}|`;
			for (const key of this.cache.keys()) if (key.startsWith(prefix) && key !== keepKey) this.cache.delete(key);
		}
	};
	var PAGE_SELECTORS = {
		updatePanel: "#UpdatePanel1",
		view: ".kl-view",
		viewRoots: ".kl-view",
		summary: "#DV_Resumo_sin",
		summaryLabel: "#Label_infoSIN",
		historyLinks: "#hButAcompanhamentoSIN, #hlkObs",
		item: "#txtNumero, input[name$=\"txtNumero\"]"
	};
	var ASPNET_DISCOVERY_TIMEOUT_MS = 8e3;
	var ASPNET_DISCOVERY_INTERVAL_MS = 250;
	var subscribers = new Set();
	var manager = null;
	var discoveryTimer = 0;
	var discoveryWaitsForLoad = false;
	var notify = () => {
		for (const subscriber of [...subscribers]) {
			if (!subscribers.has(subscriber)) continue;
			try {
				subscriber();
			} catch (error) {
				queueMicrotask(() => {
					throw error;
				});
			}
		}
	};
	function attachManager() {
		const discovered = (typeof unsafeWindow !== "undefined" ? unsafeWindow : window).Sys?.WebForms?.PageRequestManager?.getInstance?.();
		if (!discovered) return false;
		manager = discovered;
		manager.add_endRequest(notify);
		return true;
	}
	function stopPolling() {
		if (discoveryTimer) window.clearInterval(discoveryTimer);
		discoveryTimer = 0;
	}
	function stopDiscovery() {
		stopPolling();
		if (discoveryWaitsForLoad) {
			window.removeEventListener("load", handleLoadDiscovery);
			discoveryWaitsForLoad = false;
		}
	}
	function handleLoadDiscovery() {
		discoveryWaitsForLoad = false;
		if (!manager && subscribers.size > 0) attachManager();
	}
	function subscribeAspNetEndRequest(handler) {
		const subscriber = () => handler();
		subscribers.add(subscriber);
		if (!manager && !discoveryTimer) {
			const deadline = Date.now() + ASPNET_DISCOVERY_TIMEOUT_MS;
			discoveryTimer = window.setInterval(() => {
				if (attachManager()) {
					stopDiscovery();
					return;
				}
				if (Date.now() > deadline) stopPolling();
			}, ASPNET_DISCOVERY_INTERVAL_MS);
			if (!discoveryWaitsForLoad) {
				window.addEventListener("load", handleLoadDiscovery, { once: true });
				discoveryWaitsForLoad = true;
			}
		}
		return () => {
			subscribers.delete(subscriber);
			if (subscribers.size > 0) return;
			stopDiscovery();
			if (manager) {
				try {
					manager.remove_endRequest(notify);
				} catch {}
				manager = null;
			}
		};
	}
	var SETTINGS_KEY = "km_sin_sidebar_settings_v2";
	var LEGACY_SETTINGS_KEY = "km_sin_sidebar_settings_v1";
	var SETTINGS_CHANGED_EVENT = "km-sin-sidebar-settings-changed";
	var DEFAULT_SETTINGS = {
		alwaysOpen: false,
		timelineMode: "yellow-only"
	};
	var unsavedPreference = null;
	function normalizeTimelineMode(value, fallback) {
		return value === "yellow-only" || value === "all" ? value : fallback;
	}
	function getAlwaysOpenMenuLabel(alwaysOpen) {
		return alwaysOpen ? "Desativar acompanhamento sempre visível" : "Ativar acompanhamento sempre visível";
	}
	function getInlinePanelToggleLabel(panelOpen) {
		return panelOpen ? "Ocultar painel" : "Mostrar painel";
	}
	function readStoredRaw() {
		return localStorage.getItem(SETTINGS_KEY);
	}
	function parseStoredSettings(raw, fallbackMode) {
		const parsed = JSON.parse(raw);
		return {
			alwaysOpen: parsed.alwaysOpen === true,
			timelineMode: normalizeTimelineMode(parsed.timelineMode, fallbackMode)
		};
	}
	function parseStoredSettingsOrDefault(raw) {
		try {
			return parseStoredSettings(raw, DEFAULT_SETTINGS.timelineMode);
		} catch {
			return { ...DEFAULT_SETTINGS };
		}
	}
	function migrateLegacySettings() {
		try {
			const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_KEY);
			if (!legacyRaw) return null;
			const migratedSettings = {
				...parseStoredSettings(legacyRaw, "all"),
				alwaysOpen: false
			};
			localStorage.setItem(SETTINGS_KEY, JSON.stringify(migratedSettings));
			return migratedSettings;
		} catch {
			return null;
		}
	}
	function loadSettings() {
		let stored;
		try {
			stored = readStoredRaw();
		} catch {
			return { ...unsavedPreference?.settings ?? DEFAULT_SETTINGS };
		}
		if (unsavedPreference && stored === unsavedPreference.storedBeforeFailure) return { ...unsavedPreference.settings };
		unsavedPreference = null;
		if (stored) return parseStoredSettingsOrDefault(stored);
		return migrateLegacySettings() ?? { ...DEFAULT_SETTINGS };
	}
	function saveSettings(settings) {
		let storedBeforeWrite = null;
		try {
			storedBeforeWrite = readStoredRaw();
		} catch {}
		let persisted = false;
		try {
			localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
			unsavedPreference = null;
			persisted = true;
		} catch {
			unsavedPreference = {
				settings: { ...settings },
				storedBeforeFailure: storedBeforeWrite
			};
		}
		globalThis.dispatchEvent(new CustomEvent(SETTINGS_CHANGED_EVENT, { detail: settings }));
		return persisted;
	}
	function isHiddenElement(element) {
		if (element.hidden || element.style.display === "none" || element.style.visibility === "hidden") return true;
		const view = element.ownerDocument.defaultView;
		if (!view) return false;
		for (let node = element; node; node = node.parentElement) if (node.hidden || node.style.display === "none" || view.getComputedStyle(node).display === "none") return true;
		return false;
	}
	function injectStyleOnce(id, cssText) {
		if (document.getElementById(id)) return;
		const style = document.createElement("style");
		style.id = id;
		style.textContent = cssText;
		document.head.appendChild(style);
	}
	function isElementVisible(element) {
		if (!(element instanceof HTMLElement)) return false;
		return !isHiddenElement(element);
	}
	function getCandidateScore(element, extras = {}) {
		let score = 0;
		if (isElementVisible(element)) score += 100;
		if (extras.hasLink) score += 30;
		if (extras.hasSummaryLabel) score += 20;
		if (element.closest(".km-sin-main")) score += 10;
		return score;
	}
	function pickBestElement(candidates, scorer) {
		let best = null;
		let bestScore = Number.NEGATIVE_INFINITY;
		for (const candidate of candidates) {
			const score = scorer(candidate);
			if (score > bestScore) {
				best = candidate;
				bestScore = score;
			}
		}
		return best;
	}
	function withNativeSecurityToken(url) {
		const absoluteUrl = absolutizeUrl(url);
		if (!absoluteUrl) return null;
		try {
			const resolved = new URL(absoluteUrl);
			if (resolved.searchParams.has("k")) return resolved.toString();
			const currentToken = getSearchParamInsensitive(new URL(window.location.href), "k");
			if (!currentToken) return resolved.toString();
			resolved.search = `${resolved.search}${resolved.search ? "&" : "?"}k=${encodeURIComponent(currentToken)}`;
			return resolved.toString();
		} catch {
			return absoluteUrl;
		}
	}
	function getCurrentLocationHints() {
		try {
			const url = new URL(window.location.href);
			return {
				itemId: getSearchParamInsensitive(url, "IdItem"),
				sinId: getSearchParamInsensitive(url, "IdSIN")
			};
		} catch {
			return {
				itemId: null,
				sinId: null
			};
		}
	}
	function absolutizeUrl(url) {
		try {
			return new URL(String(url ?? ""), window.location.href).toString();
		} catch {
			return null;
		}
	}
	function extractUrlFromJsFunction(href, functionNames) {
		const raw = String(href ?? "");
		if (!raw) return null;
		for (const name of functionNames) {
			const matcher = new RegExp(`${name}\\s*\\(\\s*['"]([^'"]+)['"]`, "i");
			const match = raw.match(matcher);
			if (match?.[1]) return absolutizeUrl(match[1]);
		}
		const genericOpen = raw.match(/\bopen\w*\s*\(\s*['"]([^'"]*\.aspx[^'"]*)['"]/i);
		if (genericOpen?.[1]) return absolutizeUrl(genericOpen[1]);
		return null;
	}
	function extractHistoryUrlFromHref(href) {
		return withNativeSecurityToken(extractUrlFromJsFunction(href, [
			"OpenWindowsWHR",
			"OpenWindowsWHRNS",
			"OpenNewTab"
		]));
	}
	function extractHistoryIdentityFromHref(href) {
		return extractHistoryIdentityFromUrl(extractHistoryUrlFromHref(href));
	}
	function hasAcompanhamentoLabel(text) {
		const lowered = text.toLowerCase();
		if (lowered.includes("acompanhamento")) return true;
		return /[^\x00-\x7f]/.test(lowered) && normalizeTextNoAccent(lowered).includes("acompanhamento");
	}
	function findHistoryLink(root) {
		const direct = pickBestElement(Array.from(root.querySelectorAll(PAGE_SELECTORS.historyLinks)), (anchor) => getCandidateScore(anchor, { hasLink: true }));
		if (direct) return direct;
		const namedCandidates = [];
		for (const anchor of root.querySelectorAll("a")) if (hasAcompanhamentoLabel(anchor.textContent || "")) namedCandidates.push(anchor);
		return pickBestElement(namedCandidates, (anchor) => getCandidateScore(anchor, { hasLink: true }));
	}
	function extractItemId(root) {
		const fromField = pickBestElement(Array.from(root.querySelectorAll(PAGE_SELECTORS.item)), (input) => getCandidateScore(input));
		return fromField?.value ? normalizeSpaces(fromField.value) : null;
	}
	function extractSinIdFromSummary(summaryEl) {
		if (!summaryEl) return null;
		const infoMatch = (summaryEl.querySelector(PAGE_SELECTORS.summaryLabel)?.textContent || "").match(/\bSIN:\s*(\d+)/i);
		return infoMatch?.[1] ? infoMatch[1] : null;
	}
	function findPrimaryItemField(locationHints) {
		return pickBestElement(Array.from(document.querySelectorAll(PAGE_SELECTORS.item)), (input) => {
			let score = getCandidateScore(input);
			const value = normalizeSpaces(input.value);
			if (value) score += 20;
			if (locationHints.itemId && value === locationHints.itemId) score += 40;
			return score;
		});
	}
	function findBestViewRoot() {
		const locationHints = getCurrentLocationHints();
		const primaryItemField = findPrimaryItemField(locationHints);
		return pickBestElement(Array.from(document.querySelectorAll(PAGE_SELECTORS.viewRoots)), (element) => {
			const score = getCandidateScore(element, {
				hasLink: Boolean(element.querySelector(PAGE_SELECTORS.historyLinks)),
				hasSummaryLabel: Boolean(element.querySelector(PAGE_SELECTORS.summaryLabel))
			});
			let bonus = 0;
			const rootItemId = extractItemId(element);
			const rootSummarySinId = extractSinIdFromSummary(element.querySelector(PAGE_SELECTORS.summary));
			if (primaryItemField && element.contains(primaryItemField)) bonus += 80;
			if (rootItemId) bonus += 12;
			if (rootSummarySinId) bonus += 8;
			if (locationHints.itemId && rootItemId && rootItemId === locationHints.itemId) bonus += 40;
			if (locationHints.sinId && rootSummarySinId && rootSummarySinId === locationHints.sinId) bonus += 25;
			return score + bonus;
		});
	}
	function findBestSummary(scope) {
		return pickBestElement(Array.from(scope.querySelectorAll(PAGE_SELECTORS.summary)), (element) => getCandidateScore(element, {
			hasLink: Boolean(findHistoryLink(element)),
			hasSummaryLabel: Boolean(element.querySelector(PAGE_SELECTORS.summaryLabel))
		}));
	}
	function readPageContext() {
		const viewRoot = findBestViewRoot();
		const scope = viewRoot ?? document;
		const summaryEl = findBestSummary(scope);
		const linkEl = summaryEl ? findHistoryLink(summaryEl) || findHistoryLink(scope) : findHistoryLink(scope);
		const itemId = extractItemId(scope);
		const summarySinId = extractSinIdFromSummary(summaryEl);
		const historyIdentity = linkEl ? extractHistoryIdentityFromHref(linkEl.getAttribute("href")) : null;
		return {
			itemId,
			historyUrl: historyIdentity?.absoluteUrl || null,
			historyIdentity,
			sinId: historyIdentity?.id || summarySinId,
			summarySinId,
			viewRoot,
			summaryEl,
			linkEl
		};
	}
	function resolveQuickPageContext() {
		return readPageContext();
	}
	function toSinPageContext(context) {
		const { viewRoot, summaryEl, linkEl, historyIdentity, summarySinId } = context;
		const sinIdFromLink = historyIdentity?.id || null;
		const hasTrustedLink = Boolean(linkEl && historyIdentity?.absoluteUrl && sinIdFromLink);
		const isStable = Boolean(viewRoot && summaryEl && hasTrustedLink && (!sinIdFromLink || !summarySinId || sinIdFromLink === summarySinId));
		return {
			...context,
			isStable,
			historyUrl: isStable ? context.historyUrl : null
		};
	}
	function resolvePageContext() {
		return toSinPageContext(readPageContext());
	}
	var CONTEXT_DEBOUNCE_MS = 80;
	var CONTEXT_MUTATION_SELECTOR = [
		PAGE_SELECTORS.updatePanel,
		PAGE_SELECTORS.view,
		PAGE_SELECTORS.summary,
		PAGE_SELECTORS.summaryLabel,
		PAGE_SELECTORS.historyLinks,
		PAGE_SELECTORS.item
	].join(", ");
	var OWN_UI_MUTATION_SELECTOR = [
		".km-sin-aside",
		".km-sin-inline-toggle",
		"[data-km-ncm-root=\"1\"]",
		"[data-km-unspsc-quick=\"1\"]",
		"[data-km-unspsc-toast=\"1\"]",
		"#km-sin-sidebar-style",
		"#km-unspsc-quick-style",
		"#km-ncm-assist-style"
	].join(", ");
	function getMutationElement(node) {
		if (node.nodeType === 1) return node;
		return node.parentElement;
	}
	function isOwnedUiNode(node) {
		const element = getMutationElement(node);
		return Boolean(element?.matches(OWN_UI_MUTATION_SELECTOR) || element?.closest(OWN_UI_MUTATION_SELECTOR));
	}
	function nodeTouchesContext(node) {
		const element = getMutationElement(node);
		return Boolean(element?.matches(CONTEXT_MUTATION_SELECTOR) || element?.closest(CONTEXT_MUTATION_SELECTOR) || element?.querySelector(CONTEXT_MUTATION_SELECTOR));
	}
	function hasRelevantContextMutation(records) {
		return records.some((record) => {
			const target = getMutationElement(record.target);
			if (target?.closest(OWN_UI_MUTATION_SELECTOR)) return false;
			const changedNodes = [...record.addedNodes, ...record.removedNodes];
			if (changedNodes.length > 0 && changedNodes.every(isOwnedUiNode)) return false;
			if (target?.matches(CONTEXT_MUTATION_SELECTOR) || target?.closest(CONTEXT_MUTATION_SELECTOR)) return true;
			return changedNodes.some((node) => !isOwnedUiNode(node) && nodeTouchesContext(node));
		});
	}
	var PageLifecycle = class {
		options;
		destroyAspNet = null;
		destroyContextEvents = null;
		observedContextSignature = null;
		observedLinkEl = null;
		observedViewRoot = null;
		constructor(options) {
			this.options = options;
		}
		start() {
			if (this.destroyContextEvents) return;
			this.destroyContextEvents = this.bindContextEvents();
			if (this.options.hookAspNet ?? true) this.destroyAspNet = subscribeAspNetEndRequest(this.handlePageLifecycleEvent);
		}
		destroy() {
			this.destroyAspNet?.();
			this.destroyContextEvents?.();
			this.destroyAspNet = null;
			this.destroyContextEvents = null;
		}
		handleStorageEvent = (event) => {
			const storageEvent = event;
			if (storageEvent.key !== null && storageEvent.key !== "km_sin_sidebar_settings_v2") return;
			this.options.onSettingsChange();
		};
		handleSettingsChanged = () => this.options.onSettingsChange();
		handlePageLifecycleEvent = (event) => {
			if (event?.type === "pageshow" && !event.persisted) return;
			const context = resolveQuickPageContext();
			this.rememberContext(context);
			this.options.onContextChange(context);
		};
		refreshIfChanged() {
			const context = resolveQuickPageContext();
			if (this.isObservedContext(context) && (this.options.isPanelMounted?.() ?? true)) return;
			this.rememberContext(context);
			this.options.onContextChange(context);
		}
		rememberContext(context) {
			this.observedContextSignature = this.captureContextSignature(context);
			this.observedLinkEl = context.linkEl;
			this.observedViewRoot = context.viewRoot;
		}
		isObservedContext(context) {
			return this.captureContextSignature(context) === this.observedContextSignature && context.linkEl === this.observedLinkEl && context.viewRoot === this.observedViewRoot;
		}
		captureContextSignature(context) {
			return [
				window.location.href,
				context.itemId || "sem-item",
				context.summarySinId || "sem-sin-resumo",
				context.historyIdentity?.fingerprint || context.historyUrl || context.sinId || "sem-histórico"
			].join("|");
		}
		bindContextEvents() {
			let disposed = false;
			let mutationObserver = null;
			let mutationTimer = 0;
			const observeRoot = document.body ?? document.documentElement;
			const timerHost = observeRoot?.ownerDocument.defaultView ?? window;
			const handleMutation = () => {
				if (disposed) return;
				mutationTimer = 0;
				this.refreshIfChanged();
			};
			window.addEventListener("storage", this.handleStorageEvent);
			window.addEventListener(SETTINGS_CHANGED_EVENT, this.handleSettingsChanged);
			window.addEventListener("pageshow", this.handlePageLifecycleEvent);
			window.addEventListener("popstate", this.handlePageLifecycleEvent);
			window.addEventListener("hashchange", this.handlePageLifecycleEvent);
			if (observeRoot) {
				this.rememberContext(resolveQuickPageContext());
				mutationObserver = new MutationObserver((records) => {
					if (!hasRelevantContextMutation(records) || mutationTimer) return;
					mutationTimer = timerHost.setTimeout(handleMutation, CONTEXT_DEBOUNCE_MS);
				});
				mutationObserver.observe(observeRoot, {
					childList: true,
					subtree: true,
					characterData: true,
					attributes: true,
					attributeFilter: [
						"href",
						"value",
						"style",
						"class",
						"hidden"
					]
				});
			}
			return () => {
				disposed = true;
				if (mutationTimer) timerHost.clearTimeout(mutationTimer);
				mutationObserver?.disconnect();
				window.removeEventListener("storage", this.handleStorageEvent);
				window.removeEventListener(SETTINGS_CHANGED_EVENT, this.handleSettingsChanged);
				window.removeEventListener("pageshow", this.handlePageLifecycleEvent);
				window.removeEventListener("popstate", this.handlePageLifecycleEvent);
				window.removeEventListener("hashchange", this.handlePageLifecycleEvent);
			};
		}
	};
	var INLINE_PASSTHROUGH_TAGS = new Set([
		"B",
		"STRONG",
		"I",
		"EM",
		"U",
		"BR",
		"SPAN"
	]);
	var DISCARDED_SUBTREE_TAGS = new Set([
		"SCRIPT",
		"STYLE",
		"NOSCRIPT",
		"TEMPLATE",
		"OBJECT",
		"IFRAME",
		"EMBED"
	]);
	var PLAIN_URL_PATTERN = /https?:\/\/[^\s<>()"']+/gi;
	var SNAPSHOT_PASSTHROUGH_TAGS = new Set([
		"ARTICLE",
		"B",
		"BLOCKQUOTE",
		"BR",
		"CODE",
		"DIV",
		"EM",
		"FIELDSET",
		"H1",
		"H2",
		"H3",
		"H4",
		"H5",
		"H6",
		"HR",
		"I",
		"LEGEND",
		"LI",
		"OL",
		"P",
		"PRE",
		"SECTION",
		"SMALL",
		"SPAN",
		"STRONG",
		"TABLE",
		"TBODY",
		"TD",
		"TH",
		"THEAD",
		"TR",
		"U",
		"UL"
	]);
	function resolveSafeLinkUrl(href, baseUrl) {
		try {
			const base = new URL(baseUrl, window.location.href);
			const url = new URL(href, base);
			const protocol = url.protocol.toLowerCase();
			if (protocol !== "https:" && protocol !== "http:") return null;
			return url;
		} catch {
			return null;
		}
	}
	function buildAnchor(url, text) {
		const anchor = document.createElement("a");
		anchor.href = url.toString();
		anchor.target = "_blank";
		anchor.rel = "noreferrer noopener";
		anchor.textContent = text;
		return anchor;
	}
	function sanitizeTextNode(text, baseUrl) {
		const fragment = document.createDocumentFragment();
		let cursor = 0;
		for (const match of text.matchAll(PLAIN_URL_PATTERN)) {
			const index = match.index ?? 0;
			const rawUrl = match[0];
			if (index > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, index)));
			const [urlText, trailingPunctuation] = splitTrailingChars(rawUrl, ".,;:!?");
			const url = resolveSafeLinkUrl(urlText, baseUrl);
			fragment.appendChild(url ? buildAnchor(url, urlText) : document.createTextNode(urlText));
			if (trailingPunctuation) fragment.appendChild(document.createTextNode(trailingPunctuation));
			cursor = index + rawUrl.length;
		}
		if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)));
		return fragment.childNodes.length === 1 ? fragment.firstChild : fragment;
	}
	function renderInlineText(value, baseUrl = window.location.href) {
		const fragment = document.createDocumentFragment();
		fragment.appendChild(sanitizeTextNode(value ?? "", baseUrl));
		return fragment;
	}
	function sanitizeNode(node, baseUrl, options) {
		if (node.nodeType === Node.TEXT_NODE) return sanitizeTextNode(node.textContent ?? "", baseUrl);
		if (!(node instanceof Element)) return null;
		const tag = node.tagName.toUpperCase();
		if (DISCARDED_SUBTREE_TAGS.has(tag)) return null;
		if (tag === "A") {
			const text = normalizeSpaces(node.textContent || "");
			const href = node.getAttribute("href") || "";
			if (!text) return null;
			if (!href || /^javascript:/i.test(href)) return document.createTextNode(text);
			const url = resolveSafeLinkUrl(href, baseUrl);
			if (!url) return document.createTextNode(text);
			return buildAnchor(url, text);
		}
		const fragment = document.createDocumentFragment();
		for (const child of node.childNodes) {
			const sanitizedChild = sanitizeNode(child, baseUrl, options);
			if (sanitizedChild) fragment.appendChild(sanitizedChild);
		}
		if (!options.passthroughTags.has(tag)) return fragment;
		if (tag === "BR") return document.createElement("br");
		const safeEl = document.createElement(tag.toLowerCase());
		safeEl.appendChild(fragment);
		return safeEl;
	}
	function sanitizeInlineHtml(value, baseUrl = window.location.href) {
		const input = String(value ?? "");
		if (!input.includes("<")) {
			const container = document.createElement("div");
			container.appendChild(sanitizeTextNode(input, baseUrl));
			return container.innerHTML;
		}
		const template = document.createElement("template");
		template.innerHTML = input;
		const container = document.createElement("div");
		for (const child of template.content.childNodes) {
			const sanitized = sanitizeNode(child, baseUrl, { passthroughTags: INLINE_PASSTHROUGH_TAGS });
			if (sanitized) container.appendChild(sanitized);
		}
		return container.innerHTML;
	}
	function sanitizeSnapshotElement(value, baseUrl = window.location.href) {
		const container = document.createElement("div");
		const input = String(value ?? "").trim();
		if (!input) return container;
		const doc = new DOMParser().parseFromString(input, "text/html");
		const root = doc.body ?? doc.documentElement;
		for (const child of root.childNodes) {
			const sanitized = sanitizeNode(child, baseUrl, { passthroughTags: SNAPSHOT_PASSTHROUGH_TAGS });
			if (sanitized) container.appendChild(sanitized);
		}
		return container;
	}
	var STYLE_ID$2 = "km-sin-sidebar-style";
	var LAYOUT_SELECTOR = ".km-sin-layout[data-km-sin-root=\"1\"]";
	function resolveSnapshotBody(snapshot) {
		if (!snapshot) return "<p>Nenhum snapshot seguro estava disponível para este histórico.</p><p>Use \"Abrir histórico nativo em nova aba\" acima para acessar a página original.</p>";
		return snapshot.innerHTML || "<p>O histórico não trouxe conteúdo visual seguro para exibir inline.</p>";
	}
	function buildInlineSnapshotSrcdoc(snapshotHtml) {
		return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8">
    <meta name="color-scheme" content="light only">
    <meta name="darkreader-lock">
    <style>
      :root { color-scheme: light only !important; }
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff !important;
        color: #111827 !important;
        font: 14px/1.55 Segoe UI, Arial, sans-serif;
      }
      body {
        padding: 16px;
      }
      .km-sin-snapshot-note {
        margin: 0 0 16px;
        padding: 12px 14px;
        border-radius: 10px;
        border: 1px solid #cbd5e1;
        background: #f8fafc;
        color: #334155;
        font-size: 13px;
      }
      .km-sin-snapshot {
        display: grid;
        gap: 12px;
        word-break: break-word;
      }
      .km-sin-snapshot a {
        color: #0f4c81;
      }
      .km-sin-snapshot table {
        width: 100%;
        border-collapse: collapse;
      }
      .km-sin-snapshot td,
      .km-sin-snapshot th {
        border: 1px solid #d4d8de;
        padding: 6px 8px;
        vertical-align: top;
      }
      .km-sin-snapshot fieldset {
        border: 1px solid #d4d8de;
        border-radius: 10px;
        padding: 12px;
      }
      .km-sin-snapshot pre,
      .km-sin-snapshot code {
        white-space: pre-wrap;
      }
    </style>
  </head>
  <body>
    <div class="km-sin-snapshot-note">Visualização segura em modo somente leitura. Scripts, formulários, imagens e recursos externos do HTML original foram removidos.</div>
    <main class="km-sin-snapshot">${snapshotHtml}</main>
  </body>
</html>`;
	}
	function injectStyles() {
		injectStyleOnce(STYLE_ID$2, `
    .km-sin-inline-toggle {
      display:inline-flex;
      align-items:center;
      margin-left:8px;
      vertical-align:middle
    }
    .km-sin-toggle {
      border:1px solid #cbd5e1;
      background:#fff;
      color:#334155;
      border-radius:999px;
      padding:4px 10px;
      font-size:12px;
      font-weight:600;
      line-height:1.3;
      cursor:pointer;
      transition:background 120ms ease,border-color 120ms ease,color 120ms ease
    }
    .km-sin-toggle:hover {
      background:#f8fafc;
      border-color:#94a3b8
    }
    .km-sin-layout {
      display:grid;
      grid-template-columns:minmax(0,1fr) minmax(320px,360px);
      gap:20px;
      align-items:start;
      margin-top:12px
    }
    .km-sin-layout.km-sin-collapsed {
      grid-template-columns:minmax(0,1fr)
    }
    .km-sin-main,.km-sin-aside {
      min-width:0;
      min-height:0
    }
    .km-sin-aside[hidden] {
      display:none!important
    }
    .km-sin-card {
      position:sticky;
      top:12px;
      display:flex;
      flex-direction:column;
      max-height:calc(100vh - 24px);
      background:#fff;
      border:1px solid #d4d8de;
      border-radius:12px;
      box-shadow:0 12px 28px rgba(15,23,42,.08);
      overflow:hidden
    }
    .km-sin-head {
      display:flex;
      align-items:flex-start;
      justify-content:space-between;
      gap:12px;
      padding:14px 16px 12px;
      border-bottom:1px solid #e7eaee;
      background:linear-gradient(180deg,#f8fafc 0,#fff 100%)
    }
    .km-sin-label {
      margin:0 0 4px;
      font-size:11px;
      letter-spacing:.08em;
      text-transform:uppercase;
      color:#52606d
    }
    .km-sin-title {
      margin:0;
      font-size:18px;
      line-height:1.2;
      color:#1f2937
    }
    .km-sin-meta,.km-sin-state {
      padding:0 16px;
      color:#52606d;
      font-size:12px
    }
    .km-sin-meta {
      padding-top:12px
    }
    .km-sin-state {
      padding-top:8px;
      padding-bottom:8px
    }
    .km-sin-state.is-error {
      color:#b42318
    }
    .km-sin-state.is-warning {
      color:#9a6700
    }
    .km-sin-actions {
      display:flex;
      gap:8px;
      align-items:center;
      flex-shrink:0;
      flex-wrap:wrap;
      justify-content:flex-end
    }
    .km-sin-link-btn,.km-sin-mode-btn {
      border:1px solid #cbd5e1;
      background:#fff;
      color:#334155;
      border-radius:999px;
      padding:6px 12px;
      font-size:12px;
      font-weight:600;
      cursor:pointer;
      text-decoration:none;
      transition:background 120ms ease,border-color 120ms ease,color 120ms ease
    }
    .km-sin-link-btn:hover,.km-sin-mode-btn:hover {
      background:#f8fafc;
      border-color:#94a3b8
    }
    .km-sin-link-btn:disabled {
      cursor:default;
      opacity:.65
    }
    .km-sin-mode-btn {
      border-color:#bfd7ff;
      color:#0f4c81;
      background:#eef6ff
    }
    .km-sin-mode-btn[data-mode="yellow-only"] {
      background:#fff4e5;
      border-color:#f5c67a;
      color:#8a4b08
    }
    .km-sin-body {
      flex:1 1 auto;
      min-height:0;
      padding:12px 16px 16px;
      overflow-y:auto;
      overflow-x:hidden;
      overscroll-behavior:contain;
      -webkit-overflow-scrolling:touch;
      scrollbar-gutter:stable;
      touch-action:pan-y
    }
    .km-sin-empty {
      padding:14px;
      background:#f8fafc;
      border:1px dashed #cbd5e1;
      border-radius:10px;
      color:#52606d;
      font-size:13px
    }
    .km-sin-empty-actions {
      display:flex;
      gap:8px;
      flex-wrap:wrap;
      margin-top:12px
    }
    .km-sin-banner {
      margin-bottom:12px;
      padding:12px 14px;
      border-radius:10px;
      background:#fff4e5;
      border:1px solid #f5c67a;
      color:#8a4b08;
      font-size:13px
    }
    .km-sin-group+.km-sin-group {
      margin-top:16px
    }
    .km-sin-day {
      margin:0 0 10px;
      font-size:13px;
      font-weight:700;
      color:#334155
    }
    .km-sin-list,.km-sin-notes {
      display:grid;
      gap:10px
    }
    .km-sin-item {
      border:1px solid #e5e7eb;
      border-radius:10px;
      background:#fff;
      padding:12px
    }
    .km-sin-item.is-attention {
      border-color:#f1a4a4;
      background:linear-gradient(180deg,#fff6f6 0,#fffdfd 100%);
      box-shadow:inset 0 0 0 1px rgba(185,28,28,.08)
    }
    .km-sin-item-meta {
      display:flex;
      flex-wrap:wrap;
      gap:8px;
      align-items:center;
      margin-bottom:8px;
      font-size:12px;
      color:#64748b
    }
    .km-sin-time {
      font-weight:700;
      color:#334155
    }
    .km-sin-stage,.km-sin-attention-chip {
      display:inline-flex;
      align-items:center;
      padding:3px 8px;
      border-radius:999px;
      font-weight:700;
      font-size:11px;
      text-transform:uppercase
    }
    .km-sin-stage {
      background:#e2e8f0;
      color:#334155
    }
    .km-sin-attention-chip {
      background:#fee2e2;
      color:#b42318;
      border:1px solid #f5b4b4
    }
    .km-sin-desc {
      color:#1f2937;
      font-size:13px;
      line-height:1.5;
      word-break:break-word
    }
    .km-sin-desc a {
      color:#0f4c81
    }
    .km-sin-notes {
      margin-top:10px;
      gap:8px
    }
    .km-sin-note {
      padding:9px 10px;
      border-radius:9px;
      background:#fff7bf;
      border:1px solid #e6d665;
      color:#6a5600;
      font-size:12px;
      line-height:1.45;
      font-weight:600
    }
    .km-sin-frame {
      width:100%;
      min-height:70vh;
      border:1px solid #d4d8de;
      border-radius:10px;
      background:#fff;
      color-scheme:light;
      forced-color-adjust:none
    }
    @media (max-width:1360px) {
      .km-sin-layout {
        grid-template-columns:minmax(0,1fr)
      }
      .km-sin-card {
        position:relative;
        top:0;
        max-height:none
      }
      .km-sin-body {
        max-height:none
      }
    }
  `);
	}
	function ensureShell(viewRoot) {
		let existing = null;
		for (const child of viewRoot.children) if (child instanceof HTMLElement && child.matches(LAYOUT_SELECTOR)) {
			existing = child;
			break;
		}
		if (existing) {
			const mainEl = existing.querySelector(".km-sin-main");
			const asideEl = existing.querySelector(".km-sin-aside");
			const metaEl = existing.querySelector(".km-sin-meta");
			const stateEl = existing.querySelector(".km-sin-state");
			const bodyEl = existing.querySelector(".km-sin-body");
			const inlineButton = existing.querySelector("[data-role=\"inline\"]");
			const modeButton = existing.querySelector("[data-role=\"mode\"]");
			if (mainEl && asideEl && metaEl && stateEl && bodyEl && inlineButton && modeButton) return {
				layoutEl: existing,
				mainEl,
				asideEl,
				metaEl,
				stateEl,
				bodyEl,
				inlineButton,
				modeButton
			};
			const contentEl = existing.querySelector(".km-sin-main");
			if (contentEl) existing.before(...Array.from(contentEl.childNodes));
			existing.remove();
		}
		const layoutEl = document.createElement("div");
		layoutEl.className = "km-sin-layout";
		layoutEl.dataset.kmSinRoot = "1";
		const mainEl = document.createElement("div");
		mainEl.className = "km-sin-main";
		const asideEl = document.createElement("aside");
		asideEl.className = "km-sin-aside";
		const card = document.createElement("section");
		card.className = "km-sin-card";
		const head = document.createElement("div");
		head.className = "km-sin-head";
		const titleWrap = document.createElement("div");
		const label = document.createElement("p");
		label.className = "km-sin-label";
		label.textContent = "Klassmatt";
		const title = document.createElement("h2");
		title.className = "km-sin-title";
		title.textContent = "KM Acompanhamento";
		titleWrap.append(label, title);
		const actions = document.createElement("div");
		actions.className = "km-sin-actions";
		const inlineButton = document.createElement("button");
		inlineButton.type = "button";
		inlineButton.className = "km-sin-link-btn";
		inlineButton.dataset.role = "inline";
		inlineButton.textContent = "Ver inline";
		const modeButton = document.createElement("button");
		modeButton.type = "button";
		modeButton.className = "km-sin-mode-btn";
		modeButton.dataset.role = "mode";
		modeButton.textContent = "Tudo";
		actions.append(inlineButton, modeButton);
		head.append(titleWrap, actions);
		const metaEl = document.createElement("div");
		metaEl.className = "km-sin-meta";
		const stateEl = document.createElement("div");
		stateEl.className = "km-sin-state";
		const bodyEl = document.createElement("div");
		bodyEl.className = "km-sin-body";
		bodyEl.tabIndex = 0;
		card.append(head, metaEl, stateEl, bodyEl);
		asideEl.appendChild(card);
		while (viewRoot.firstChild) {
			const node = viewRoot.firstChild;
			mainEl.appendChild(node);
		}
		layoutEl.append(mainEl, asideEl);
		viewRoot.appendChild(layoutEl);
		return {
			layoutEl,
			mainEl,
			asideEl,
			metaEl,
			stateEl,
			bodyEl,
			inlineButton,
			modeButton
		};
	}
	function renderEmpty(shell, message) {
		const node = document.createElement("div");
		node.className = "km-sin-empty";
		node.textContent = message;
		shell.bodyEl.replaceChildren(node);
	}
	function setShellState(shell, text, tone = "default") {
		shell.stateEl.textContent = text;
		shell.stateEl.classList.remove("is-warning", "is-error");
		if (tone === "warning") shell.stateEl.classList.add("is-warning");
		if (tone === "error") shell.stateEl.classList.add("is-error");
	}
	function setShellMeta(shell, text) {
		shell.metaEl.textContent = text;
	}
	function buildEventNode(event, historyUrl) {
		const item = document.createElement("article");
		item.className = "km-sin-item";
		if (event.hasAttentionHighlight) item.classList.add("is-attention");
		const meta = document.createElement("div");
		meta.className = "km-sin-item-meta";
		const addMeta = (text, className) => {
			const span = document.createElement("span");
			if (className) span.className = className;
			span.textContent = text;
			meta.appendChild(span);
		};
		addMeta(event.hora || "Sem hora", "km-sin-time");
		addMeta(event.usuario || "Usuário não identificado");
		if (event.stage) addMeta(event.stage, "km-sin-stage");
		if (event.hasAttentionHighlight) addMeta("Destaque", "km-sin-attention-chip");
		const desc = document.createElement("div");
		desc.className = "km-sin-desc";
		if (event.descricaoHtml) {
			const html = sanitizeInlineHtml(event.descricaoHtml, historyUrl);
			if (html) desc.innerHTML = html;
			else desc.replaceChildren(renderInlineText(event.descricao, historyUrl));
		} else desc.replaceChildren(renderInlineText(event.descricao, historyUrl));
		item.append(meta, desc);
		if (event.yellowComments.length > 0) {
			const notes = document.createElement("div");
			notes.className = "km-sin-notes";
			for (const comment of event.yellowComments) {
				const note = document.createElement("div");
				note.className = "km-sin-note";
				note.replaceChildren(renderInlineText(comment, historyUrl));
				notes.appendChild(note);
			}
			item.appendChild(notes);
		}
		return item;
	}
	function appendDiagnostic(parent, diagnostic) {
		if (!diagnostic) return;
		const banner = document.createElement("div");
		banner.className = "km-sin-banner";
		banner.textContent = diagnostic;
		parent.appendChild(banner);
	}
	function appendEvents(parent, model, lastGroup) {
		let currentDay = lastGroup?.dataset.day;
		let list = lastGroup?.querySelector(".km-sin-list") ?? null;
		for (const event of model.timeline) {
			if (event.dia !== currentDay || !list) {
				currentDay = event.dia;
				const section = document.createElement("section");
				section.className = "km-sin-group";
				section.dataset.day = currentDay;
				const heading = document.createElement("h3");
				heading.className = "km-sin-day";
				heading.textContent = currentDay || "Sem data";
				list = document.createElement("div");
				list.className = "km-sin-list";
				section.append(heading, list);
				parent.appendChild(section);
			}
			list.appendChild(buildEventNode(event, model.historyUrl));
		}
	}
	function appendLoadMore(parent, model) {
		const loadedCount = model.loadedCount ?? model.timeline.length;
		if (!model.onLoadMore || model.totalCount === void 0 || loadedCount >= model.totalCount) return;
		const actions = document.createElement("div");
		actions.className = "km-sin-empty-actions";
		const button = document.createElement("button");
		button.type = "button";
		button.className = "km-sin-link-btn";
		button.dataset.act = "load-more";
		button.textContent = `Carregar mais (${loadedCount}/${model.totalCount})`;
		button.onclick = model.onLoadMore;
		actions.appendChild(button);
		parent.appendChild(actions);
	}
	function renderTimeline(shell, model) {
		const fragment = document.createDocumentFragment();
		appendDiagnostic(fragment, model.diagnostic);
		appendEvents(fragment, model);
		appendLoadMore(fragment, model);
		shell.bodyEl.replaceChildren(fragment);
	}
	function appendTimeline(shell, model) {
		shell.bodyEl.querySelector("[data-act=\"load-more\"]")?.parentElement?.remove();
		const groups = shell.bodyEl.querySelectorAll(".km-sin-group");
		appendEvents(shell.bodyEl, model, groups.item(groups.length - 1));
		appendLoadMore(shell.bodyEl, model);
	}
	function renderIframeFallbackPrompt(shell, diagnostic, onDemandLoad) {
		const fragment = document.createDocumentFragment();
		appendDiagnostic(fragment, diagnostic);
		const empty = document.createElement("div");
		empty.className = "km-sin-empty";
		empty.textContent = "Não foi possível exibir este histórico automaticamente. Se precisar, carregue uma visualização segura em modo somente leitura.";
		const actions = document.createElement("div");
		actions.className = "km-sin-empty-actions";
		const button = document.createElement("button");
		button.type = "button";
		button.className = "km-sin-link-btn";
		button.dataset.act = "load-fallback";
		button.textContent = "Carregar visualização segura";
		button.onclick = () => {
			button.disabled = true;
			onDemandLoad();
		};
		actions.appendChild(button);
		empty.appendChild(actions);
		fragment.appendChild(empty);
		shell.bodyEl.replaceChildren(fragment);
	}
	function renderIframeFallback(shell, options) {
		const { url, diagnostic, rawHtml, baseUrl } = options;
		const safeUrl = getSafeHistoryUrl(url);
		if (!safeUrl) {
			renderEmpty(shell, "O link do histórico foi bloqueado por origem inesperada.");
			return;
		}
		const fragment = document.createDocumentFragment();
		appendDiagnostic(fragment, diagnostic);
		const links = document.createElement("div");
		links.className = "km-sin-snapshot-links";
		const seenUrls = new Set();
		const appendLink = (href, text) => {
			if (seenUrls.has(href)) return;
			seenUrls.add(href);
			const anchor = document.createElement("a");
			anchor.href = href;
			anchor.textContent = text;
			anchor.target = "_blank";
			anchor.rel = "noreferrer noopener";
			const paragraph = document.createElement("p");
			paragraph.append(anchor);
			links.append(paragraph);
		};
		appendLink(safeUrl, "Abrir histórico nativo em nova aba");
		const snapshot = rawHtml ? sanitizeSnapshotElement(rawHtml, baseUrl || safeUrl) : null;
		for (const anchor of Array.from(snapshot?.querySelectorAll("a") ?? [])) {
			appendLink(anchor.href, anchor.textContent || anchor.href);
			anchor.replaceWith(document.createTextNode(anchor.textContent || anchor.href));
		}
		fragment.append(links);
		const iframe = document.createElement("iframe");
		iframe.className = "km-sin-frame";
		iframe.loading = "lazy";
		iframe.referrerPolicy = "no-referrer";
		iframe.setAttribute("sandbox", "");
		iframe.setAttribute("data-darkreader-ignore", "");
		iframe.setAttribute("data-darkreader-skip", "");
		iframe.title = "KM Acompanhamento (isolado)";
		iframe.srcdoc = buildInlineSnapshotSrcdoc(resolveSnapshotBody(snapshot));
		fragment.appendChild(iframe);
		shell.bodyEl.replaceChildren(fragment);
	}
	var RENDER_BATCH_SIZE = 30;
	var CONTEXT_CONFIRM_DELAY_MS = 140;
	var SinSidebarApp = class {
		history = new HistoryRepository();
		lifecycle;
		settings = loadSettings();
		loadSerial = 0;
		currentShell = null;
		currentViewRoot = null;
		currentContext = null;
		latestParsed = null;
		latestResult = null;
		latestResultScope = null;
		renderedCount = 0;
		inlinePanelOverride = null;
		panelOpen = this.settings.alwaysOpen;
		currentContextKey = null;
		toggleHost = null;
		toggleButton = null;
		toggleParent = null;
		handleToggleClick = () => {
			const nextOpen = !this.panelOpen;
			this.inlinePanelOverride = nextOpen === this.settings.alwaysOpen ? null : nextOpen;
			this.panelOpen = nextOpen;
			this.syncInlineToggle(resolveQuickPageContext());
			if (!nextOpen) {
				this.closePanel();
				return;
			}
			this.hydrate(true);
		};
		handleModeToggleClick = () => {
			this.settings = {
				...this.settings,
				timelineMode: this.settings.timelineMode === "all" ? "yellow-only" : "all"
			};
			saveSettings(this.settings);
			if (!this.currentShell) return;
			this.syncModeButton(this.currentShell);
			this.renderedCount = 0;
			this.renderStoredTimeline(this.currentShell);
		};
		handleInlineRender = () => {
			const context = this.currentContext ?? resolvePageContext();
			const shell = this.currentShell;
			if (!this.isLatestResultFor(context)) return;
			const safeHistoryUrl = getSafeHistoryUrl(context.historyUrl);
			if (shell && safeHistoryUrl) {
				this.history.abort();
				setShellState(shell, "Exibindo visualização segura do histórico...", "default");
				renderIframeFallback(shell, {
					url: safeHistoryUrl,
					rawHtml: this.latestResult?.inlineHtml,
					baseUrl: this.latestResult?.inlineBaseUrl
				});
				return;
			}
			if (shell) {
				setShellState(shell, "Histórico bloqueado por origem inesperada.", "warning");
				renderEmpty(shell, "O link do histórico foi bloqueado por segurança porque aponta para uma origem inesperada.");
			}
		};
		handleLoadMoreClick = () => {
			const shell = this.resolveConnectedShell();
			if (!shell || !this.latestParsed) return;
			const visibleTimeline = this.getVisibleTimeline();
			const previousCount = this.renderedCount;
			this.renderedCount = Math.min(this.renderedCount + RENDER_BATCH_SIZE, visibleTimeline.length);
			this.renderStoredTimeline(shell, previousCount);
		};
		handleSettingsChange = () => {
			this.applySettings(loadSettings());
		};
		handleContextChange = (quickContext) => {
			this.syncSettingsFromStorage();
			this.syncContextScope(quickContext);
			if (this.panelOpen) {
				this.hydrate(false, quickContext);
				return;
			}
			this.syncClosedState(quickContext);
		};
		constructor(options = {}) {
			this.lifecycle = new PageLifecycle({
				hookAspNet: options.hookAspNet,
				onContextChange: this.handleContextChange,
				onSettingsChange: this.handleSettingsChange,
				isPanelMounted: () => this.currentShell?.layoutEl.isConnected === true
			});
		}
		init() {
			injectStyles();
			this.lifecycle.start();
			if (this.panelOpen) {
				this.hydrate();
				return;
			}
			this.syncClosedState();
		}
		destroy() {
			this.loadSerial++;
			this.panelOpen = false;
			this.inlinePanelOverride = null;
			this.currentContext = null;
			this.currentContextKey = null;
			this.lifecycle.destroy();
			this.history.abort();
			this.removeInlineToggle();
			this.clearParsedState();
			this.hideCurrentSidebar(true);
		}
		applySettings(nextSettings) {
			const { alwaysOpenChanged, modeChanged, wasOpen } = this.updateSettingsState(nextSettings);
			if (!alwaysOpenChanged && !modeChanged) return;
			this.syncInlineToggle(resolveQuickPageContext());
			if (!this.panelOpen) {
				if (wasOpen) {
					this.closePanel();
					return;
				}
				this.syncClosedState();
				return;
			}
			if (!wasOpen || !this.currentShell) {
				this.hydrate();
				return;
			}
			this.syncModeButton(this.currentShell);
			if (modeChanged && this.latestParsed) {
				this.renderedCount = 0;
				this.renderStoredTimeline(this.currentShell);
			}
		}
		async hydrate(force = false, quickContext = resolveQuickPageContext()) {
			const serial = ++this.loadSerial;
			this.clearParsedState();
			this.currentContext = null;
			if (this.currentShell) this.currentShell.inlineButton.disabled = true;
			this.syncSettingsFromStorage();
			this.pruneDisconnectedShell();
			this.syncContextScope(quickContext);
			this.syncInlineToggle(quickContext);
			if (!this.panelOpen) {
				this.hideCurrentSidebar();
				return;
			}
			const initialContext = toSinPageContext(quickContext);
			const confirmedContext = await this.confirmTrustedContext(initialContext, serial);
			if (serial !== this.loadSerial || !this.panelOpen) return;
			const context = confirmedContext ?? initialContext;
			this.syncContextScope(context);
			if (!context.viewRoot) {
				this.hideCurrentSidebar();
				return;
			}
			const shell = this.ensureCurrentShell(context.viewRoot);
			this.bindShellActions(shell);
			this.syncModeButton(shell);
			this.setAsideVisible(shell, true);
			const safeHistoryUrl = getSafeHistoryUrl(context.historyUrl);
			if (!context.summaryEl) {
				this.renderWaitingState(shell, {
					meta: "Aguardando área de resumo da SIN",
					message: "A tela ainda não expôs o resumo da SIN nesta atualização.",
					body: "Espere a página terminar de atualizar e, se precisar, feche e abra o painel quando o resumo reaparecer.",
					inlineAvailable: false
				});
				return;
			}
			shell.inlineButton.disabled = true;
			if (!context.historyIdentity?.absoluteUrl) {
				this.renderWaitingState(shell, {
					meta: context.itemId ? `Item ${context.itemId} • aguardando link nativo` : "Aguardando link nativo do acompanhamento",
					message: "Modo leve: sem link nativo confiável.",
					body: "O painel só busca o acompanhamento quando o link nativo estiver visível nesta tela.",
					inlineAvailable: Boolean(safeHistoryUrl)
				});
				return;
			}
			if (!confirmedContext || !context.isStable) {
				this.renderWaitingState(shell, {
					meta: context.sinId ? `SIN ${context.sinId} • aguardando consistência` : "Aguardando consistência da SIN",
					message: "O contexto ainda não ficou consistente nesta atualização.",
					body: "Aguarde o próximo refresh da página ou feche e abra o painel quando a tela estabilizar.",
					inlineAvailable: Boolean(safeHistoryUrl)
				});
				return;
			}
			this.currentContext = confirmedContext;
			setShellMeta(shell, confirmedContext.sinId ? `SIN ${confirmedContext.sinId} • histórico sob demanda` : "Histórico do item carregado sob demanda");
			setShellState(shell, "Carregando histórico...", "default");
			renderEmpty(shell, "Buscando o conteúdo de KM Acompanhamento...");
			let result;
			try {
				result = await this.history.get(confirmedContext, force);
			} catch (error) {
				if (serial !== this.loadSerial || isAbortError(error)) return;
				result = {
					mode: "error",
					timeline: [],
					diagnostic: "Falha ao buscar ou interpretar o histórico.",
					actionHint: "Feche e abra o painel novamente para tentar de novo."
				};
			}
			if (serial !== this.loadSerial || !this.panelOpen) return;
			this.renderResult(shell, confirmedContext, result);
		}
		renderWaitingState(shell, options) {
			this.history.abort();
			this.clearParsedState();
			shell.inlineButton.disabled = !options.inlineAvailable;
			setShellMeta(shell, options.meta);
			setShellState(shell, options.message, "warning");
			renderEmpty(shell, options.body);
		}
		renderResult(shell, context, result) {
			const safeHistoryUrl = getSafeHistoryUrl(context.historyUrl);
			this.clearParsedState();
			if (!safeHistoryUrl) {
				shell.inlineButton.disabled = true;
				setShellState(shell, "Histórico bloqueado por origem inesperada.", "warning");
				renderEmpty(shell, "O contexto não possui uma URL confiável de histórico.");
				return;
			}
			this.latestResult = result;
			this.latestResultScope = this.getContextScopeKey(context);
			shell.inlineButton.disabled = result.mode === "session-error";
			if (result.mode === "parsed") {
				this.latestParsed = {
					allTimeline: result.timeline,
					yellowTimeline: result.timeline.filter((event) => event.yellowComments.length > 0),
					historyUrl: safeHistoryUrl,
					result
				};
				this.renderedCount = 0;
				this.renderStoredTimeline(shell);
				return;
			}
			if (result.mode === "session-error") {
				setShellState(shell, "Sessão expirada ou acesso negado.", "error");
				renderEmpty(shell, [result.diagnostic, result.actionHint].filter(Boolean).join(" ") || "A sessão do Klassmatt expirou. Recarregue a página (F5).");
				return;
			}
			if (result.mode === "empty") {
				setShellState(shell, "Nenhum evento encontrado no histórico.", "warning");
				renderEmpty(shell, result.diagnostic || "O histórico não trouxe eventos para este item.");
				return;
			}
			if (result.mode === "blocked" || result.mode === "iframe") {
				setShellState(shell, result.mode === "blocked" ? "Histórico bloqueado por segurança." : result.diagnostic || "Não foi possível exibir o histórico. Visualização segura disponível sob demanda.", "warning");
				renderIframeFallbackPrompt(shell, result.diagnostic, () => {
					if (this.latestResult !== result || this.currentShell !== shell || !this.panelOpen || this.latestResultScope !== this.getContextScopeKey(resolveQuickPageContext())) return;
					setShellState(shell, "Carregando visualização segura...", "warning");
					renderIframeFallback(shell, {
						url: safeHistoryUrl,
						diagnostic: result.diagnostic,
						rawHtml: result.inlineHtml,
						baseUrl: result.inlineBaseUrl
					});
				});
				return;
			}
			const displayMsg = [result.diagnostic, result.actionHint].filter(Boolean).join(" ");
			setShellState(shell, result.diagnostic || "Falha ao carregar o histórico.", "error");
			renderEmpty(shell, displayMsg || "Não foi possível renderizar o acompanhamento.");
		}
		renderStoredTimeline(shell, appendFrom) {
			if (!this.latestParsed) return;
			const visibleTimeline = this.getVisibleTimeline();
			if (visibleTimeline.length === 0) {
				setShellState(shell, "Nenhum comentário amarelo encontrado.", "warning");
				renderEmpty(shell, "Ative o modo Tudo para ver o acompanhamento completo deste item.");
				return;
			}
			if (this.renderedCount === 0) this.renderedCount = Math.min(RENDER_BATCH_SIZE, visibleTimeline.length);
			else this.renderedCount = Math.min(this.renderedCount, visibleTimeline.length);
			const renderedTimeline = appendFrom === void 0 ? visibleTimeline.slice(0, this.renderedCount) : visibleTimeline.slice(appendFrom, this.renderedCount);
			const loadedCount = appendFrom === void 0 ? renderedTimeline.length : this.renderedCount;
			setShellState(shell, this.buildTimelineSummary(loadedCount, visibleTimeline.length), "default");
			const model = {
				historyUrl: this.latestParsed.historyUrl,
				diagnostic: this.latestParsed.result.diagnostic,
				timeline: renderedTimeline,
				loadedCount,
				totalCount: visibleTimeline.length,
				onLoadMore: loadedCount < visibleTimeline.length ? this.handleLoadMoreClick : null
			};
			if (appendFrom === void 0) renderTimeline(shell, model);
			else appendTimeline(shell, model);
		}
		ensureCurrentShell(viewRoot) {
			if (this.currentShell && this.currentViewRoot === viewRoot && this.currentShell.layoutEl.isConnected) return this.currentShell;
			this.currentShell = ensureShell(viewRoot);
			this.currentViewRoot = viewRoot;
			return this.currentShell;
		}
		resolveConnectedShell() {
			this.pruneDisconnectedShell();
			if (this.currentShell?.layoutEl.isConnected) return this.currentShell;
			const viewRoot = this.currentContext?.viewRoot?.isConnected ? this.currentContext.viewRoot : resolvePageContext().viewRoot;
			if (!viewRoot) return null;
			return this.ensureCurrentShell(viewRoot);
		}
		bindShellActions(shell) {
			shell.inlineButton.onclick = this.handleInlineRender;
			shell.modeButton.onclick = this.handleModeToggleClick;
		}
		syncPanelOpenState() {
			this.panelOpen = this.inlinePanelOverride ?? this.settings.alwaysOpen;
		}
		isLatestResultFor(context) {
			if (!this.latestResult) return false;
			const scope = this.getContextScopeKey(context);
			return scope === this.latestResultScope && scope === this.getContextScopeKey(resolveQuickPageContext());
		}
		getContextScopeKey(context) {
			const identityScope = context.historyIdentity?.fingerprint || context.historyUrl || context.sinId || context.summarySinId || null;
			if (!identityScope && !context.itemId) return null;
			return [context.itemId || "sem-item", identityScope || "sem-contexto"].join("|");
		}
		syncContextScope(context) {
			const nextContextKey = this.getContextScopeKey(context);
			if (!nextContextKey) return;
			if (this.currentContextKey && this.currentContextKey !== nextContextKey) this.inlinePanelOverride = null;
			this.currentContextKey = nextContextKey;
			this.syncPanelOpenState();
		}
		syncInlineToggle(context = resolveQuickPageContext()) {
			const linkEl = context.linkEl;
			const parent = linkEl?.parentElement;
			if (!linkEl || !parent) {
				this.removeInlineToggle();
				return;
			}
			if (!this.toggleHost || !this.toggleButton || !this.toggleHost.isConnected || this.toggleParent !== parent) {
				this.removeInlineToggle();
				const host = document.createElement("span");
				host.className = "km-sin-inline-toggle";
				const button = document.createElement("button");
				button.type = "button";
				button.className = "km-sin-toggle";
				button.addEventListener("click", this.handleToggleClick);
				host.appendChild(button);
				linkEl.insertAdjacentElement("afterend", host);
				this.toggleHost = host;
				this.toggleButton = button;
				this.toggleParent = parent;
			}
			const toggleHost = this.toggleHost;
			const toggleButton = this.toggleButton;
			if (!toggleHost || !toggleButton) return;
			if (toggleHost.previousElementSibling !== linkEl) linkEl.insertAdjacentElement("afterend", toggleHost);
			const label = getInlinePanelToggleLabel(this.panelOpen);
			toggleButton.textContent = label;
			toggleButton.title = label;
			toggleButton.setAttribute("aria-pressed", String(this.panelOpen));
		}
		removeInlineToggle() {
			if (this.toggleHost?.isConnected) this.toggleHost.remove();
			this.toggleHost = null;
			this.toggleButton = null;
			this.toggleParent = null;
		}
		syncModeButton(shell) {
			const mode = this.settings.timelineMode;
			shell.modeButton.dataset.mode = mode;
			shell.modeButton.textContent = mode === "all" ? "Amarelos" : "Tudo";
			shell.modeButton.title = mode === "all" ? "Clique para mostrar somente os comentários amarelos" : "Clique para mostrar todo o acompanhamento";
		}
		setAsideVisible(shell, visible) {
			shell.asideEl.hidden = !visible;
			shell.layoutEl.classList.toggle("km-sin-collapsed", !visible);
		}
		async confirmTrustedContext(context, serial) {
			if (context.isStable && context.historyIdentity?.fingerprint) return context;
			await new Promise((resolve) => {
				window.setTimeout(resolve, CONTEXT_CONFIRM_DELAY_MS);
			});
			if (serial !== this.loadSerial || !this.panelOpen) return null;
			const secondRead = resolvePageContext();
			return secondRead.isStable && Boolean(secondRead.historyIdentity?.fingerprint) ? secondRead : null;
		}
		syncClosedState(context = resolveQuickPageContext()) {
			this.pruneDisconnectedShell();
			this.syncContextScope(context);
			this.syncInlineToggle(context);
			if (!this.panelOpen) this.hideCurrentSidebar();
		}
		closePanel() {
			this.panelOpen = false;
			this.loadSerial++;
			this.history.abort();
			this.clearParsedState();
			this.currentContext = null;
			this.hideCurrentSidebar(true);
			this.syncInlineToggle(resolveQuickPageContext());
		}
		hideCurrentSidebar(clearBody = false) {
			if (this.currentShell?.layoutEl.isConnected) {
				if (clearBody) this.currentShell.bodyEl.replaceChildren();
				this.currentShell.inlineButton.disabled = true;
				this.currentShell.asideEl.hidden = true;
				this.currentShell.layoutEl.classList.add("km-sin-collapsed");
			}
			this.pruneDisconnectedShell();
		}
		pruneDisconnectedShell() {
			if (this.currentShell && !this.currentShell.layoutEl.isConnected) {
				this.currentShell = null;
				this.currentViewRoot = null;
				this.currentContext = null;
			}
		}
		syncSettingsFromStorage() {
			this.updateSettingsState(loadSettings());
		}
		updateSettingsState(nextSettings) {
			const alwaysOpenChanged = nextSettings.alwaysOpen !== this.settings.alwaysOpen;
			const modeChanged = nextSettings.timelineMode !== this.settings.timelineMode;
			const wasOpen = this.panelOpen;
			this.settings = nextSettings;
			if (alwaysOpenChanged) this.inlinePanelOverride = null;
			this.syncPanelOpenState();
			return {
				alwaysOpenChanged,
				modeChanged,
				wasOpen
			};
		}
		clearParsedState() {
			this.latestParsed = null;
			this.latestResult = null;
			this.latestResultScope = null;
			this.renderedCount = 0;
		}
		getVisibleTimeline() {
			if (!this.latestParsed) return [];
			return this.settings.timelineMode === "yellow-only" ? this.latestParsed.yellowTimeline : this.latestParsed.allTimeline;
		}
		buildTimelineSummary(loadedCount, totalVisible) {
			if (!this.latestParsed) return "Histórico carregado.";
			if (this.settings.timelineMode === "yellow-only") return loadedCount < totalVisible ? `Exibindo ${loadedCount} de ${totalVisible} evento(s) com comentário amarelo` : `Exibindo ${totalVisible} evento(s) com comentário amarelo`;
			const totalEventos = this.latestParsed.result.summary.totalEventos;
			const totalYellowEvents = this.latestParsed.result.summary.totalYellowEvents;
			if (loadedCount < totalVisible) return totalYellowEvents > 0 ? `Exibindo ${loadedCount} de ${totalEventos} evento(s) (${totalYellowEvents} com amarelo)` : `Exibindo ${loadedCount} de ${totalEventos} evento(s) da SIN`;
			return totalYellowEvents > 0 ? `Exibindo ${totalEventos} evento(s) (${totalYellowEvents} com amarelo)` : `Exibindo todos os ${totalEventos} evento(s) da SIN`;
		}
	};
	var SUPPORTED_ITEM_PATHS = [/\/SIN_Item_Edita\.aspx$/i, /\/ITEM_Edita\.aspx$/i];
	var CONTEXT_HINT_SELECTOR = [
		PAGE_SELECTORS.updatePanel,
		PAGE_SELECTORS.view,
		PAGE_SELECTORS.summary,
		PAGE_SELECTORS.historyLinks
	].join(", ");
	function isSupportedItemPath(pathname) {
		return SUPPORTED_ITEM_PATHS.some((pattern) => pattern.test(String(pathname || "")));
	}
	function shouldBootstrapSinSidebar(pathname = window.location.pathname, doc = document, protocol = window.location.protocol) {
		if (String(protocol || "").toLowerCase() !== "https:") return false;
		if (!isSupportedItemPath(pathname)) return false;
		return Boolean(doc.querySelector(CONTEXT_HINT_SELECTOR));
	}
	function asPlain(raw) {
		return {
			kind: "plain",
			raw,
			text: raw
		};
	}
	function buildNestingDepth(text) {
		const depthAt = new Uint16Array(text.length + 1);
		let depth = 0;
		for (let index = 0; index < text.length; index++) {
			depthAt[index] = depth;
			const char = text[index];
			if (char === "(" || char === "[" || char === "{") depth++;
			else if (char === ")" || char === "]" || char === "}") depth = Math.max(0, depth - 1);
		}
		depthAt[text.length] = depth;
		return depthAt;
	}
	function collectMarkerCandidates(text) {
		const markerPattern = /(?:^|[\s:.;])((?:-+)(?:\s+-+)*)\s+/g;
		const depthAt = buildNestingDepth(text);
		const candidates = [];
		let match;
		while ((match = markerPattern.exec(text)) !== null) {
			const group = match[1];
			const groupOffset = match[0].indexOf(group);
			const markerStart = match.index + groupOffset;
			if (depthAt[markerStart] > 0) continue;
			const runs = group.split(/\s+/);
			let level = 0;
			for (const run of runs) {
				if (!/^-+$/.test(run) || run.length > 6) return null;
				level = Math.max(level, run.length);
			}
			candidates.push({
				markerStart,
				contentStart: markerPattern.lastIndex,
				level
			});
		}
		return candidates;
	}
	function parseNcmDescription(input) {
		const raw = String(input ?? "").replace(/\r\n?/g, "\n").trim();
		if (!raw) return asPlain("");
		const text = raw.replace(/\s+/g, " ").trim();
		const candidates = collectMarkerCandidates(text);
		if (!candidates || candidates.length === 0) return asPlain(raw);
		let firstIndex = -1;
		let punctuationFallback = -1;
		for (let index = 0; index < candidates.length; index++) {
			const candidate = candidates[index];
			if (candidate.level !== 1) continue;
			const prefix = text.slice(0, candidate.markerStart).trim();
			if (!prefix) continue;
			if (/[.:;]$/.test(prefix)) {
				firstIndex = index;
				break;
			}
			if (punctuationFallback === -1) punctuationFallback = index;
		}
		if (firstIndex === -1) firstIndex = punctuationFallback;
		if (firstIndex === -1) return asPlain(raw);
		const first = candidates[firstIndex];
		const baseText = text.slice(0, first.markerStart).trim();
		if (!baseText) return asPlain(raw);
		const markers = [{
			...first,
			level: 1
		}];
		let previous = markers[0];
		for (let index = firstIndex + 1; index < candidates.length; index++) {
			const candidate = candidates[index];
			const previousText = text.slice(previous.contentStart, candidate.markerStart).trim();
			let level = candidate.level;
			if (previousText.endsWith(":")) level = Math.max(level, previous.level + 1);
			if (level <= previous.level) continue;
			if (level > 6) return asPlain(raw);
			previous = {
				...candidate,
				level
			};
			markers.push(previous);
		}
		const root = {
			level: 0,
			text: baseText,
			children: []
		};
		let parent = root;
		for (let index = 0; index < markers.length; index++) {
			const end = index + 1 < markers.length ? markers[index + 1].markerStart : text.length;
			const segmentText = text.slice(markers[index].contentStart, end).trim();
			if (!segmentText) return asPlain(raw);
			const node = {
				level: markers[index].level,
				text: segmentText,
				children: []
			};
			parent.children.push(node);
			parent = node;
		}
		return {
			kind: "tree",
			raw,
			root
		};
	}
	var QUICK_SELECTOR = "[data-km-unspsc-quick=\"1\"]";
	var OWNED_SELECTOR = `${QUICK_SELECTOR}, [data-km-unspsc-toast="1"]`;
	var UNSPSC_SELECTORS = {
		nativeCode: "input#txtCodUNSPSC, input[name$=\"$txtCodUNSPSC\"]",
		nativeValue: "input#txtUNSPSC, input[name$=\"$txtUNSPSC\"]",
		nativeLookup: "input#ibutUNSPSC, input[name$=\"$ibutUNSPSC\"]",
		modalCode: "input[name$=\"$txtCodigoUnspsc\"], input#txtCodigoUnspsc",
		modalSearch: "input[name$=\"$butPesquisar\"], input#butPesquisar",
		modalResults: "#divUNSPSC",
		modalGrid: "#dgUNSPSC",
		modalClose: "input[name$=\"$butFechar\"], input#butFechar",
		modalCancel: "input[name$=\"$butCancelar\"], input#butCancelar"
	};
	function isUsableElement(element) {
		return element.isConnected && !isHiddenElement(element);
	}
	function getCurrentItemScope() {
		const url = new URL(window.location.href);
		const fieldId = Array.from(document.querySelectorAll("#txtNumero, input[name$=\"txtNumero\"]")).find((input) => isUsableElement(input))?.value.trim();
		const itemId = getSearchParamInsensitive(url, "IdItem") || fieldId;
		return itemId && /^\d+$/.test(itemId) ? `${url.origin}${url.pathname.toLowerCase()}|${itemId}${fieldId ? `|field=${fieldId}` : ""}` : null;
	}
	function findUnspscModal() {
		const codeInputs = Array.from(document.querySelectorAll(UNSPSC_SELECTORS.modalCode));
		for (const codeInput of codeInputs) {
			const table = codeInput.closest("table");
			if (table && isUsableElement(codeInput) && table.querySelector(UNSPSC_SELECTORS.modalSearch) && table.querySelector(UNSPSC_SELECTORS.modalClose)) return table;
		}
		return null;
	}
	function markUnspscModal(modal) {
		if (modal) modal.dataset.kmUnspscModal = "1";
	}
	function findNativeUnspscElements() {
		const values = Array.from(document.querySelectorAll(UNSPSC_SELECTORS.nativeValue));
		const modal = findUnspscModal();
		for (const value of values) {
			if (!value.readOnly || !isUsableElement(value) || modal?.contains(value)) continue;
			const lookup = (value.parentElement ?? document).querySelector(UNSPSC_SELECTORS.nativeLookup) ?? document.querySelector(UNSPSC_SELECTORS.nativeLookup);
			if (lookup && isUsableElement(lookup)) return {
				value,
				lookup
			};
		}
		return null;
	}
	function hasNativeUnspscCodeInput() {
		return Array.from(document.querySelectorAll(UNSPSC_SELECTORS.nativeCode)).some((input) => isUsableElement(input));
	}
	function normalizeUnspscCode(value) {
		return String(value || "").replace(/\D/g, "");
	}
	function extractCurrentCode(value) {
		return value.match(/^\s*(\d{8})(?:\D|$)/)?.[1] || "";
	}
	function setInputValue(input, value) {
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		if (setter) setter.call(input, value);
		else input.value = value;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	}
	function snapshotElement(element) {
		return {
			element: element ?? null,
			child: element?.firstElementChild,
			text: element?.textContent
		};
	}
	function hasElementChanged(snapshot, element) {
		return (element ?? null) !== snapshot.element || element?.firstElementChild !== snapshot.child || element?.textContent !== snapshot.text;
	}
	function findExactResult(code) {
		const grid = findUnspscModal()?.querySelector(UNSPSC_SELECTORS.modalGrid);
		if (!grid) return null;
		for (const row of grid.querySelectorAll("tr")) {
			if (normalizeUnspscCode(Array.from(row.querySelectorAll("a, span, td")).find((element) => element.id === "lbCodigo" || /\$lbCodigo$/.test(element.getAttribute("name") || ""))?.textContent || "") !== code) continue;
			const selector = row.querySelector("input[name$=\"$ckSelUNSPSC\"], input[id$=\"ckSelUNSPSC\"]");
			if (selector) return selector;
		}
		return null;
	}
	function observeUnspscChanges(onChange) {
		let disposed = false;
		let scheduled = false;
		let roots = [];
		const selector = Object.values(UNSPSC_SELECTORS).join(", ");
		const isOwned = (node) => {
			const element = node instanceof Element ? node : node.parentElement;
			return Boolean(element?.closest(OWNED_SELECTOR));
		};
		const local = new MutationObserver((records) => {
			if (records.some((record) => !isOwned(record.target))) notify();
		});
		function notify() {
			if (scheduled || disposed) return;
			scheduled = true;
			queueMicrotask(() => {
				scheduled = false;
				if (disposed) return;
				bindLocalRoots();
				onChange();
			});
		}
		function bindLocalRoots() {
			const value = findNativeUnspscElements()?.value;
			const code = document.querySelector(UNSPSC_SELECTORS.nativeCode);
			const scope = (element) => {
				if (!element) return null;
				const parent = element.closest("table") ?? element.parentElement;
				return parent && parent !== document.body ? parent : element;
			};
			const next = [
				scope(value),
				scope(code),
				findUnspscModal()
			].filter((element) => Boolean(element));
			if (roots.length === next.length && roots.every((root, index) => root === next[index])) return;
			roots = next;
			local.disconnect();
			for (const root of roots) local.observe(root, {
				childList: true,
				subtree: true,
				characterData: true,
				attributes: true,
				attributeFilter: [
					"value",
					"checked",
					"class",
					"style",
					"hidden"
				]
			});
		}
		const replacements = new MutationObserver((records) => {
			if (records.some((record) => [...record.addedNodes, ...record.removedNodes].some((node) => {
				if (!(node instanceof Element) || isOwned(node)) return false;
				return node.matches(selector) || Boolean(node.querySelector(selector));
			}))) notify();
		});
		bindLocalRoots();
		replacements.observe(document.body ?? document.documentElement, {
			childList: true,
			subtree: true
		});
		return () => {
			disposed = true;
			replacements.disconnect();
			local.disconnect();
		};
	}
	var STYLE_ID$1 = "km-ncm-assist-style";
	var OWN_ROOT_SELECTOR = "[data-km-ncm-root=\"1\"]";
	var STATE_KEY = "km_ncm_fiscal_auto_v1";
	var DEFAULT_INPUT_IDLE_DELAY_MS = 350;
	var DEFAULT_SYNC_DELAY_MS = 60;
	var NCM_INPUT_SELECTOR = [
		"input#txtNCMTIPI",
		"input[name$=\"txtNCMTIPI\"]",
		"input#txtNCMTipi",
		"input[name$=\"txtNCMTipi\"]",
		"input#txtNCM",
		"input[name$=\"txtNCM\"]",
		"input#txtCodNCM",
		"input[name$=\"txtCodNCM\"]",
		"input#txtCodigoNCM",
		"input[name$=\"txtCodigoNCM\"]"
	].join(", ");
	var NCM_DESCRIPTION_SELECTOR = [
		"textarea#txtDescricaNCM",
		"textarea[name$=\"txtDescricaNCM\"]",
		"textarea[id$=\"txtDescricaNCM\"]"
	].join(", ");
	var FISCAL_TAB_SELECTOR = [
		"a#lbutSelMenu",
		"a[id$=\"lbutSelMenu\"]",
		"a.AtalhoSequencial"
	].join(", ");
	function normalizeNcmCode(value) {
		return String(value ?? "").replace(/\D/g, "");
	}
	function isCompleteNcmCode(value) {
		return /^\d{8}$/.test(value);
	}
	function getNcmScope() {
		const itemScope = getCurrentItemScope();
		if (itemScope) return itemScope;
		try {
			const url = new URL(window.location.href);
			return `${url.origin}${url.pathname.toLowerCase()}|sem-item`;
		} catch {
			return `${window.location.origin}${window.location.pathname.toLowerCase()}|sem-item`;
		}
	}
	function readStoredState() {
		try {
			const raw = sessionStorage.getItem(STATE_KEY);
			if (!raw) return null;
			const parsed = JSON.parse(raw);
			if (typeof parsed.ncm === "string" && isCompleteNcmCode(parsed.ncm) && typeof parsed.scope === "string") return {
				ncm: parsed.ncm,
				scope: parsed.scope
			};
		} catch {}
		return null;
	}
	function writeStoredState(state) {
		try {
			sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
		} catch {}
	}
	function removeStoredState(state) {
		try {
			const stored = readStoredState();
			if (stored && stored.ncm === state.ncm && stored.scope === state.scope) sessionStorage.removeItem(STATE_KEY);
		} catch {}
	}
	function findNcmInput() {
		return Array.from(document.querySelectorAll(NCM_INPUT_SELECTOR)).filter((input) => !input.closest(OWN_ROOT_SELECTOR) && input.type !== "hidden" && input.type !== "button" && input.type !== "submit" && !input.disabled).find((input) => isUsableElement(input)) ?? null;
	}
	function findFiscalTabLink() {
		const links = Array.from(document.querySelectorAll(FISCAL_TAB_SELECTOR));
		for (const link of links) {
			if (link.closest(OWN_ROOT_SELECTOR) || !isUsableElement(link)) continue;
			const id = link.id || "";
			const href = link.getAttribute("href") || "";
			if (!normalizeTextNoAccent(link.textContent || "").startsWith("fiscal")) continue;
			const isMenuTab = /lbutSelMenu$/i.test(id) || /lbutSelMenu/i.test(href);
			const hasPostBack = /__doPostBack|javascript:/i.test(href);
			if (isMenuTab && hasPostBack) return link;
		}
		return null;
	}
	function findDescriptionTextareaByLabel() {
		const labels = Array.from(document.querySelectorAll("label, td, th, span"));
		for (const label of labels) {
			if (label.closest(OWN_ROOT_SELECTOR)) continue;
			if (normalizeTextNoAccent(label.textContent || "").replace(/:\s*$/, "") !== "classificacao") continue;
			const forId = label.getAttribute("for");
			const associated = forId ? document.getElementById(forId) : null;
			if (associated instanceof HTMLTextAreaElement) return associated;
			const textarea = (label.closest("tr") ?? label.parentElement)?.querySelector("textarea");
			if (textarea) return textarea;
		}
		return null;
	}
	function findNcmDescriptionTextarea() {
		const primary = Array.from(document.querySelectorAll(NCM_DESCRIPTION_SELECTOR)).filter((textarea) => !textarea.closest(OWN_ROOT_SELECTOR));
		if (primary.length > 0) return primary.find((textarea) => isUsableElement(textarea)) ?? primary[0];
		return findDescriptionTextareaByLabel();
	}
	function isOwnUiMutation(record) {
		if ((record.target instanceof Element ? record.target : record.target.parentElement)?.closest(OWN_ROOT_SELECTOR)) return true;
		if (record.type !== "childList") return false;
		const nodes = [...record.addedNodes, ...record.removedNodes];
		if (nodes.length === 0) return false;
		return nodes.every((node) => {
			const element = node instanceof Element ? node : node.parentElement;
			return Boolean(element?.matches(OWN_ROOT_SELECTOR) || element?.closest(OWN_ROOT_SELECTOR));
		});
	}
	function buildNcmTreeList(nodes, className) {
		const list = document.createElement("ul");
		list.className = className;
		nodes.forEach((node, index) => {
			const item = document.createElement("li");
			item.className = "km-ncm-node";
			item.dataset.level = String(node.level);
			const row = document.createElement("div");
			row.className = "km-ncm-row";
			if (node.level > 0) {
				const connector = document.createElement("span");
				connector.className = "km-ncm-connector";
				connector.setAttribute("aria-hidden", "true");
				connector.textContent = index === nodes.length - 1 ? "└─" : "├─";
				row.appendChild(connector);
			}
			const badge = document.createElement("span");
			badge.className = `km-ncm-badge km-ncm-badge-level-${Math.min(node.level, 3)}`;
			badge.textContent = node.level === 0 ? "Posição" : `Subnível ${node.level}`;
			const text = document.createElement("span");
			text.className = "km-ncm-text";
			text.textContent = node.text;
			row.append(badge, text);
			item.appendChild(row);
			if (node.children.length > 0) item.appendChild(buildNcmTreeList(node.children, "km-ncm-children"));
			list.appendChild(item);
		});
		return list;
	}
	function buildNcmCard(parsed, onToggle) {
		const host = document.createElement("div");
		host.className = "km-ncm-card";
		host.dataset.kmNcmRoot = "1";
		host.setAttribute("role", "region");
		host.setAttribute("aria-label", "Classificação NCM");
		const head = document.createElement("div");
		head.className = "km-ncm-head";
		const heading = document.createElement("div");
		heading.className = "km-ncm-heading";
		const eyebrow = document.createElement("span");
		eyebrow.className = "km-ncm-eyebrow";
		eyebrow.textContent = "TIPI / SH";
		const title = document.createElement("span");
		title.className = "km-ncm-title";
		title.textContent = "Classificação NCM";
		heading.append(eyebrow, title);
		const toggleButton = document.createElement("button");
		toggleButton.type = "button";
		toggleButton.className = "km-ncm-toggle-btn";
		toggleButton.addEventListener("click", onToggle);
		const body = document.createElement("div");
		body.className = "km-ncm-body";
		if (parsed.kind === "tree") body.appendChild(buildNcmTreeList([parsed.root], "km-ncm-tree"));
		else {
			const plain = document.createElement("p");
			plain.className = "km-ncm-plain";
			plain.textContent = parsed.text;
			body.appendChild(plain);
		}
		head.append(heading, toggleButton);
		host.append(head, body);
		return {
			host,
			toggleButton
		};
	}
	var NcmAssistApp = class {
		hookAspNet;
		inputIdleDelayMs;
		syncDelayMs;
		active = false;
		observer = null;
		destroyAspNet = null;
		syncTimer = 0;
		inputIdleTimer = 0;
		pendingNcm = null;
		memoryState = null;
		textarea = null;
		host = null;
		toggleButton = null;
		renderedValue = null;
		showOriginal = false;
		constructor(options = {}) {
			this.hookAspNet = options.hookAspNet ?? true;
			this.inputIdleDelayMs = options.inputIdleDelayMs ?? DEFAULT_INPUT_IDLE_DELAY_MS;
			this.syncDelayMs = options.syncDelayMs ?? DEFAULT_SYNC_DELAY_MS;
		}
		init() {
			if (this.active) return;
			this.active = true;
			this.injectStyles();
			this.bindDocumentEvents();
			this.bindObserver();
			if (this.hookAspNet) this.destroyAspNet = subscribeAspNetEndRequest(() => this.scheduleSync());
			this.sync();
		}
		destroy() {
			this.active = false;
			this.pendingNcm = null;
			this.clearInputIdleTimer();
			if (this.syncTimer) {
				window.clearTimeout(this.syncTimer);
				this.syncTimer = 0;
			}
			this.observer?.disconnect();
			this.observer = null;
			this.destroyAspNet?.();
			this.destroyAspNet = null;
			this.unbindDocumentEvents();
			this.cleanupHost();
		}
		handleInput = (event) => {
			const input = this.getNcmInputFromEvent(event);
			if (!input) return;
			this.clearInputIdleTimer();
			if (!isCompleteNcmCode(normalizeNcmCode(input.value))) return;
			this.inputIdleTimer = window.setTimeout(() => {
				this.inputIdleTimer = 0;
				const current = findNcmInput() ?? (input.isConnected ? input : null);
				if (current) this.requestFiscalClick(current.value);
			}, this.inputIdleDelayMs);
		};
		handleCommit = (event) => {
			const input = this.getNcmInputFromEvent(event);
			if (!input) return;
			this.clearInputIdleTimer();
			this.requestFiscalClick(input.value);
		};
		handleToggleClick = (event) => {
			event.preventDefault();
			event.stopPropagation();
			if (!this.active || !this.host) return;
			this.showOriginal = !this.showOriginal;
			this.applyToggleState();
		};
		bindDocumentEvents() {
			document.addEventListener("input", this.handleInput, true);
			document.addEventListener("change", this.handleCommit, true);
			document.addEventListener("focusout", this.handleCommit, true);
		}
		unbindDocumentEvents() {
			document.removeEventListener("input", this.handleInput, true);
			document.removeEventListener("change", this.handleCommit, true);
			document.removeEventListener("focusout", this.handleCommit, true);
		}
		clearInputIdleTimer() {
			if (!this.inputIdleTimer) return;
			window.clearTimeout(this.inputIdleTimer);
			this.inputIdleTimer = 0;
		}
		getNcmInputFromEvent(event) {
			const target = event.target;
			if (!(target instanceof HTMLInputElement)) return null;
			if (!target.matches(NCM_INPUT_SELECTOR) || target.closest(OWN_ROOT_SELECTOR)) return null;
			return target;
		}
		readProcessedNcm(scope) {
			if (this.memoryState?.scope === scope) return this.memoryState.ncm;
			const stored = readStoredState();
			if (stored?.scope === scope) {
				this.memoryState = stored;
				return stored.ncm;
			}
			return null;
		}
		markProcessed(ncm, scope) {
			const state = {
				ncm,
				scope
			};
			this.memoryState = state;
			writeStoredState(state);
		}
		rollbackProcessed(ncm, scope) {
			if (this.memoryState?.ncm === ncm && this.memoryState.scope === scope) this.memoryState = null;
			removeStoredState({
				ncm,
				scope
			});
		}
		requestFiscalClick(rawValue) {
			let ncm = normalizeNcmCode(rawValue);
			if (!isCompleteNcmCode(ncm)) return;
			const input = findNcmInput();
			if (input) {
				const current = normalizeNcmCode(input.value);
				if (isCompleteNcmCode(current)) ncm = current;
			}
			const scope = getNcmScope();
			if (this.readProcessedNcm(scope) === ncm) {
				this.pendingNcm = null;
				return;
			}
			const link = findFiscalTabLink();
			if (!link) {
				this.pendingNcm = ncm;
				return;
			}
			this.clickFiscalTab(link, ncm, scope);
		}
		clickFiscalTab(link, ncm, scope) {
			this.markProcessed(ncm, scope);
			this.pendingNcm = null;
			try {
				link.click();
			} catch {
				this.rollbackProcessed(ncm, scope);
			}
		}
		flushPendingClick() {
			const ncm = this.pendingNcm;
			if (!ncm) return;
			const input = findNcmInput();
			if (!input) return;
			const current = normalizeNcmCode(input.value);
			if (current !== ncm) {
				this.pendingNcm = null;
				if (isCompleteNcmCode(current)) this.requestFiscalClick(current);
				return;
			}
			const scope = getNcmScope();
			if (this.readProcessedNcm(scope) === ncm) {
				this.pendingNcm = null;
				return;
			}
			const link = findFiscalTabLink();
			if (!link) return;
			this.clickFiscalTab(link, ncm, scope);
		}
		syncHierarchy() {
			const tracked = this.textarea;
			const textarea = tracked && tracked.isConnected ? tracked : findNcmDescriptionTextarea();
			if (!textarea) {
				this.cleanupHost();
				return;
			}
			const value = textarea.value;
			if (!value.trim()) {
				this.cleanupHost();
				return;
			}
			if (!Boolean(this.host?.isConnected && this.textarea === textarea && this.host.nextElementSibling === textarea)) {
				this.cleanupHost();
				if (!isUsableElement(textarea)) return;
				this.createCard(textarea, value);
				return;
			}
			if (this.renderedValue !== value) {
				this.cleanupHost();
				this.createCard(textarea, value);
			}
		}
		createCard(textarea, value) {
			const parent = textarea.parentNode;
			if (!parent) return;
			const { host, toggleButton } = buildNcmCard(parseNcmDescription(value), this.handleToggleClick);
			parent.insertBefore(host, textarea);
			this.textarea = textarea;
			this.host = host;
			this.toggleButton = toggleButton;
			this.renderedValue = value;
			this.showOriginal = false;
			this.applyToggleState();
		}
		applyToggleState() {
			if (!this.host || !this.toggleButton) return;
			this.host.classList.toggle("km-ncm-show-original", this.showOriginal);
			const label = this.showOriginal ? "Ver árvore" : "Ver texto original";
			this.toggleButton.textContent = label;
			this.toggleButton.title = this.showOriginal ? "Voltar para a visualização em árvore" : "Exibir o texto original completo da classificação";
			this.toggleButton.setAttribute("aria-pressed", String(this.showOriginal));
		}
		cleanupHost() {
			if (this.host?.isConnected) this.host.remove();
			this.host = null;
			this.toggleButton = null;
			this.textarea = null;
			this.renderedValue = null;
			this.showOriginal = false;
		}
		scheduleSync() {
			if (!this.active || this.syncTimer) return;
			this.syncTimer = window.setTimeout(() => {
				this.syncTimer = 0;
				this.sync();
			}, this.syncDelayMs);
		}
		sync() {
			if (!this.active) return;
			this.syncHierarchy();
			this.flushPendingClick();
		}
		bindObserver() {
			const observeRoot = document.body ?? document.documentElement;
			if (!observeRoot) return;
			this.observer = new MutationObserver((records) => {
				if (records.some((record) => !isOwnUiMutation(record))) this.scheduleSync();
			});
			this.observer.observe(observeRoot, {
				childList: true,
				subtree: true,
				characterData: true,
				attributes: true,
				attributeFilter: [
					"class",
					"style",
					"hidden",
					"aria-hidden",
					"value"
				]
			});
		}
		injectStyles() {
			injectStyleOnce(STYLE_ID$1, `
      .km-ncm-card {
        box-sizing: border-box;
        display: block;
        width: 100%;
        max-width: 100%;
        margin: 8px 0 4px;
        color: #172033;
        font-family: "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
        font-size: 13px;
        font-weight: 400;
        line-height: 1.5;
        text-align: left;
        letter-spacing: normal;
        text-transform: none;
        color-scheme: light;
        background: linear-gradient(180deg, #ffffff 0%, #f6f9fe 100%);
        border: 1px solid #cbd9ea;
        border-radius: 14px;
        box-shadow: 0 8px 22px rgba(23, 32, 51, .10), inset 0 1px 0 rgba(255, 255, 255, .9);
        overflow: hidden;
        position: relative;
      }
      .km-ncm-card * { box-sizing: border-box; }
      .km-ncm-card[data-km-ncm-root="1"]:not(.km-ncm-show-original) + textarea {
        display: none !important;
      }
      .km-ncm-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        margin: 0;
        padding: 9px 12px;
        border-bottom: 1px solid #e1e9f3;
        background: linear-gradient(90deg, #f1f7ff 0%, #fbfdff 60%, #f5faff 100%);
      }
      .km-ncm-card.km-ncm-show-original .km-ncm-head {
        border-bottom-color: transparent;
      }
      .km-ncm-heading {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex: 1 1 auto;
      }
      .km-ncm-eyebrow {
        display: inline-flex;
        align-items: center;
        flex: 0 0 auto;
        margin: 0;
        padding: 2px 6px;
        border-radius: 6px;
        background: #1f4e8c;
        color: #ffffff;
        font-size: 9px;
        font-weight: 700;
        line-height: 1.4;
        letter-spacing: .08em;
        white-space: nowrap;
      }
      .km-ncm-title {
        margin: 0;
        color: #1b2b44;
        font-size: 12px;
        font-weight: 700;
        line-height: 1.35;
        letter-spacing: .02em;
      }
      .km-ncm-toggle-btn {
        flex: 0 0 auto;
        margin: 0;
        padding: 4px 10px;
        border: 1px solid #bfd0e5;
        border-radius: 999px;
        background: #ffffff;
        color: #24466f;
        font-family: inherit;
        font-size: 11px;
        font-weight: 600;
        line-height: 1.35;
        white-space: nowrap;
        cursor: pointer;
        transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
      }
      .km-ncm-toggle-btn:hover {
        background: #eef5ff;
        border-color: #8fb0d6;
      }
      .km-ncm-toggle-btn:focus-visible {
        outline: 2px solid #4d8ede;
        outline-offset: 2px;
      }
      .km-ncm-body {
        min-width: 0;
        margin: 0;
        padding: 11px 13px 13px;
      }
      .km-ncm-card.km-ncm-show-original .km-ncm-body {
        display: none;
      }
      .km-ncm-tree,
      .km-ncm-children {
        list-style: none;
        margin: 0;
        padding: 0;
        min-width: 0;
      }
      .km-ncm-children {
        display: grid;
        gap: 7px;
        margin: 8px 0 0 7px;
        padding-left: 17px;
        border-left: 1px solid #cfdbeb;
      }
      .km-ncm-node {
        min-width: 0;
        margin: 0;
        padding: 0;
      }
      .km-ncm-row {
        display: flex;
        align-items: flex-start;
        gap: 7px;
        min-width: 0;
        margin: 0;
        padding: 0;
      }
      .km-ncm-connector {
        flex: 0 0 auto;
        margin-top: 1px;
        color: #7f9bc0;
        font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
        font-size: 11px;
        font-weight: 600;
        line-height: 1.65;
        letter-spacing: -.05em;
        white-space: nowrap;
      }
      .km-ncm-badge {
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-top: 1px;
        padding: 2px 7px;
        border: 1px solid transparent;
        border-radius: 999px;
        font-size: 9.5px;
        font-weight: 700;
        line-height: 1.35;
        letter-spacing: .04em;
        text-transform: uppercase;
        white-space: nowrap;
      }
      .km-ncm-badge-level-0 { background: #e6f0ff; color: #184a86; border-color: #c0d7f5; }
      .km-ncm-badge-level-1 { background: #e7f6ef; color: #136149; border-color: #b5dfcf; }
      .km-ncm-badge-level-2 { background: #fff3dd; color: #815000; border-color: #f0d29a; }
      .km-ncm-badge-level-3 { background: #f1ecff; color: #543194; border-color: #d9c9f7; }
      .km-ncm-text {
        flex: 1 1 auto;
        min-width: 0;
        margin: 0;
        color: #1b2537;
        font-size: 12.5px;
        font-weight: 400;
        line-height: 1.55;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .km-ncm-node[data-level="0"] > .km-ncm-row .km-ncm-text {
        color: #122036;
        font-size: 13px;
        font-weight: 600;
      }
      .km-ncm-plain {
        margin: 0;
        padding: 0;
        color: #1b2537;
        font-size: 12.5px;
        font-weight: 400;
        line-height: 1.6;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      @media (max-width: 520px) {
        .km-ncm-children {
          margin-left: 2px;
          padding-left: 10px;
        }
        .km-ncm-row {
          gap: 5px;
        }
      }
    `);
		}
	};
	var PENDING_KEY = "km_unspsc_pending_v1";
	var PENDING_STAGE_VALIDITY_MS = 3e4;
	var PENDING_TOTAL_VALIDITY_MS = 12e4;
	var PENDING_STAGES = [
		"opening",
		"searching",
		"selecting",
		"closing"
	];
	function isPendingStage(value) {
		return PENDING_STAGES.some((stage) => stage === value);
	}
	function readPendingUnspsc() {
		try {
			const raw = sessionStorage.getItem(PENDING_KEY);
			if (!raw) return null;
			const parsed = JSON.parse(raw);
			const stage = parsed.stage;
			const now = Date.now();
			if (typeof parsed.code === "string" && /^\d{8}$/.test(parsed.code) && isPendingStage(stage) && typeof parsed.itemScope === "string" && parsed.itemScope === getCurrentItemScope() && typeof parsed.createdAt === "number" && Number.isFinite(parsed.createdAt) && typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) && parsed.createdAt <= parsed.updatedAt && parsed.updatedAt <= now && now - parsed.createdAt <= PENDING_TOTAL_VALIDITY_MS && now - parsed.updatedAt <= PENDING_STAGE_VALIDITY_MS) return {
				code: parsed.code,
				stage,
				itemScope: parsed.itemScope,
				createdAt: parsed.createdAt,
				updatedAt: parsed.updatedAt
			};
			clearPendingUnspsc();
			return null;
		} catch {
			clearPendingUnspsc();
			return null;
		}
	}
	function writePendingUnspsc(pending) {
		try {
			sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
		} catch {}
	}
	function clearPendingUnspsc() {
		try {
			sessionStorage.removeItem(PENDING_KEY);
		} catch {}
	}
	var STYLE_ID = "km-unspsc-quick-style";
	var UNSPSC_SYNC_DEBOUNCE_MS = 60;
	var NATIVE_VALUE_POLL_MS = 100;
	var DEFAULT_TIMEOUT_MS = 15e3;
	var DEFAULT_AUTO_SUBMIT_DELAY_MS = 180;
	var UnspscFlowError = class extends Error {
		code;
		constructor(code) {
			super("UNSPSC_" + code);
			this.code = code;
		}
	};
	var UnspscQuickFillApp = class {
		hookAspNet;
		timeoutMs;
		autoSubmitDelayMs;
		destroyDomObserver = null;
		cancelWaits = new Set();
		conditionChecks = new Set();
		destroyAspNet = null;
		syncTimer = 0;
		autoSubmitTimer = 0;
		serial = 0;
		running = false;
		activeCode = "";
		operationScope = null;
		operationCreatedAt = 0;
		statusMessage = "Digite os 8 dígitos.";
		statusTone = "idle";
		host = null;
		codeInput = null;
		status = null;
		toast = null;
		nativeValue = null;
		constructor(options = {}) {
			this.hookAspNet = options.hookAspNet ?? true;
			this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
			this.autoSubmitDelayMs = options.autoSubmitDelayMs ?? DEFAULT_AUTO_SUBMIT_DELAY_MS;
		}
		init() {
			if (this.destroyDomObserver) return;
			this.injectStyles();
			this.sync();
			this.bindMutationObserver();
			if (this.hookAspNet) this.destroyAspNet = subscribeAspNetEndRequest(() => this.scheduleSync());
			this.resumePending();
		}
		destroy() {
			this.serial++;
			this.running = false;
			if (this.syncTimer) window.clearTimeout(this.syncTimer);
			if (this.autoSubmitTimer) window.clearTimeout(this.autoSubmitTimer);
			for (const cancel of [...this.cancelWaits]) cancel();
			this.destroyDomObserver?.();
			this.destroyAspNet?.();
			this.removeHost();
			this.toast?.remove();
			document.body?.classList.remove("km-unspsc-running");
			this.destroyDomObserver = null;
			this.destroyAspNet = null;
			this.toast = null;
		}
		sync() {
			if (hasNativeUnspscCodeInput()) {
				this.removeHost();
				return;
			}
			const native = findNativeUnspscElements();
			if (!native) {
				this.removeHost();
				return;
			}
			const existingHost = native.value.parentElement?.querySelector("[data-km-unspsc-quick=\"1\"]") || null;
			if (!existingHost || !existingHost.isConnected || this.nativeValue !== native.value) {
				if (this.host?.isConnected && this.host !== existingHost) this.host.remove();
				this.createHost(native.value);
			} else {
				this.host = existingHost;
				this.codeInput = existingHost.querySelector("[data-role=\"unspsc-code\"]");
				this.status = existingHost.querySelector("[data-role=\"unspsc-status\"]");
			}
			this.nativeValue = native.value;
			if (this.codeInput && document.activeElement !== this.codeInput) this.codeInput.value = this.running ? this.activeCode : extractCurrentCode(native.value.value);
			this.renderState();
		}
		createHost(nativeValue) {
			const host = document.createElement("span");
			host.className = "km-unspsc-quick";
			host.dataset.kmUnspscQuick = "1";
			const label = document.createElement("span");
			label.className = "km-unspsc-quick-label";
			label.textContent = "Código rápido";
			const input = document.createElement("input");
			input.type = "text";
			input.className = "km-unspsc-quick-input";
			input.dataset.role = "unspsc-code";
			input.inputMode = "numeric";
			input.autocomplete = "off";
			input.maxLength = 16;
			input.pattern = "[0-9]{8}";
			input.setAttribute("aria-label", "Código UNSPSC com 8 dígitos");
			input.value = this.running ? this.activeCode : extractCurrentCode(nativeValue.value);
			input.addEventListener("input", this.handleInput);
			input.addEventListener("keydown", this.handleKeyDown);
			input.addEventListener("blur", this.handleBlur);
			const status = document.createElement("span");
			status.className = "km-unspsc-quick-status";
			status.dataset.role = "unspsc-status";
			status.setAttribute("aria-live", "polite");
			host.append(label, input, status);
			nativeValue.insertAdjacentElement("beforebegin", host);
			this.host = host;
			this.codeInput = input;
			this.status = status;
			this.nativeValue = nativeValue;
		}
		handleInput = (event) => {
			const input = event.currentTarget;
			const code = normalizeUnspscCode(input.value);
			const scope = getCurrentItemScope();
			if (input.value !== code) input.value = code;
			if (this.autoSubmitTimer) window.clearTimeout(this.autoSubmitTimer);
			if (code.length !== 8) {
				this.setState(code.length > 8 ? "Código deve ter 8 dígitos." : "Digite os 8 dígitos.", code.length > 8 ? "error" : "idle");
				return;
			}
			this.autoSubmitTimer = window.setTimeout(() => {
				this.autoSubmitTimer = 0;
				if (input.isConnected && scope === getCurrentItemScope()) this.startFill(code);
			}, this.autoSubmitDelayMs);
		};
		handleKeyDown = (event) => {
			if (event.key !== "Enter") return;
			event.preventDefault();
			if (this.autoSubmitTimer) window.clearTimeout(this.autoSubmitTimer);
			const code = normalizeUnspscCode(event.currentTarget.value);
			if (code.length === 8) this.startFill(code);
		};
		handleBlur = (event) => {
			const code = normalizeUnspscCode(event.currentTarget.value);
			if (code.length !== 8 || this.running || this.autoSubmitTimer) return;
			this.startFill(code);
		};
		beginOperation(code, message) {
			this.operationScope = getCurrentItemScope();
			this.operationCreatedAt = Date.now();
			this.running = true;
			this.activeCode = code;
			document.body.classList.add("km-unspsc-running");
			this.setState(message, "busy");
			return ++this.serial;
		}
		async startFill(code) {
			if (this.running || !/^\d{8}$/.test(code)) return;
			if (!getCurrentItemScope()) {
				clearPendingUnspsc();
				this.setState("Item não identificado. Use a lupa.", "error");
				return;
			}
			const native = findNativeUnspscElements();
			if (!native) {
				this.setState("Abra a aba Classificações e tente novamente.", "error");
				return;
			}
			if (extractCurrentCode(native.value.value) === code) {
				this.setState("UNSPSC já preenchida.", "success");
				return;
			}
			const serial = this.beginOperation(code, "Abrindo consulta UNSPSC...");
			this.persistPending(code, "opening");
			await this.executeFill(code, "opening", serial, native.lookup);
		}
		async resumePending() {
			const pending = readPendingUnspsc();
			if (hasNativeUnspscCodeInput()) {
				clearPendingUnspsc();
				return;
			}
			if (!pending || this.running || !findNativeUnspscElements()) return;
			if (!findUnspscModal() && pending.stage !== "closing") return;
			const serial = this.beginOperation(pending.code, "Retomando consulta UNSPSC...");
			this.operationCreatedAt = pending.createdAt;
			await this.executeFill(pending.code, pending.stage, serial);
		}
		async executeFill(code, stage, serial, lookup) {
			let message = "UNSPSC preenchida.";
			let tone = "success";
			try {
				if (lookup) {
					const previousModal = findUnspscModal();
					lookup.click();
					await this.waitForCondition(() => {
						const modal = findUnspscModal();
						return Boolean(modal && modal !== previousModal);
					}, serial);
				}
				this.assertActive(serial);
				markUnspscModal(findUnspscModal());
				if (stage !== "closing") {
					const modal = findUnspscModal();
					if (!(stage !== "opening" && modal?.querySelector(UNSPSC_SELECTORS.modalCode)?.value === code && modal.querySelector(UNSPSC_SELECTORS.modalGrid))) await this.searchCode(code, serial);
					await this.selectCode(code, serial);
				}
				this.assertActive(serial);
				const modal = findUnspscModal();
				if (modal) {
					const selected = findExactResult(code);
					if (modal.querySelector(UNSPSC_SELECTORS.modalCode)?.value !== code || !selected || ["checkbox", "radio"].includes(selected.type) && !selected.checked) throw new UnspscFlowError("CONTROL_UNAVAILABLE");
					this.setState("Aplicando UNSPSC ao item...", "busy");
					this.persistPending(code, "closing");
					this.requireInput(UNSPSC_SELECTORS.modalClose).click();
					await this.waitForCondition(() => !findUnspscModal(), serial);
				}
				await this.waitForCondition(() => {
					const native = findNativeUnspscElements();
					return Boolean(native && extractCurrentCode(native.value.value) === code);
				}, serial, NATIVE_VALUE_POLL_MS);
			} catch (error) {
				if (serial !== this.serial) return;
				await this.cancelModal(serial);
				message = error instanceof UnspscFlowError && error.code === "NOT_FOUND" ? "Código UNSPSC não encontrado." : "Falha na consulta. Use a lupa.";
				tone = "error";
			} finally {
				if (serial === this.serial) {
					clearPendingUnspsc();
					this.running = false;
					this.activeCode = "";
					document.body.classList.remove("km-unspsc-running");
					this.sync();
					this.setState(message, tone);
				}
			}
		}
		async searchCode(code, serial) {
			this.assertActive(serial);
			const modalCode = this.requireInput(UNSPSC_SELECTORS.modalCode);
			const search = this.requireInput(UNSPSC_SELECTORS.modalSearch);
			setInputValue(modalCode, code);
			this.setState("Pesquisando código UNSPSC...", "busy");
			this.persistPending(code, "searching");
			const previous = snapshotElement(findUnspscModal()?.querySelector(UNSPSC_SELECTORS.modalResults));
			search.click();
			await this.waitForCondition(() => {
				const results = findUnspscModal()?.querySelector(UNSPSC_SELECTORS.modalResults);
				return Boolean(results && hasElementChanged(previous, results));
			}, serial);
		}
		async selectCode(code, serial) {
			this.assertActive(serial);
			const selector = findExactResult(code);
			if (!selector) throw new UnspscFlowError("NOT_FOUND");
			if (selector.checked) return;
			this.setState("Selecionando classificação...", "busy");
			this.persistPending(code, "selecting");
			const previous = snapshotElement(findUnspscModal()?.querySelector(UNSPSC_SELECTORS.modalGrid));
			const checked = selector.checked;
			selector.click();
			await this.waitForCondition(() => {
				const grid = findUnspscModal()?.querySelector(UNSPSC_SELECTORS.modalGrid);
				return !selector.isConnected || hasElementChanged(previous, grid) || selector.checked !== checked;
			}, serial);
		}
		assertActive(serial) {
			if (serial !== this.serial || this.operationScope !== getCurrentItemScope()) throw new UnspscFlowError("CANCELLED");
		}
		persistPending(code, stage) {
			if (this.operationScope) writePendingUnspsc({
				code,
				stage,
				itemScope: this.operationScope,
				createdAt: this.operationCreatedAt,
				updatedAt: Date.now()
			});
		}
		requireInput(selector) {
			const input = findUnspscModal()?.querySelector(selector);
			if (!input) throw new UnspscFlowError("CONTROL_UNAVAILABLE");
			return input;
		}
		waitForCondition(condition, serial, pollMs = 0) {
			this.assertActive(serial);
			if (condition()) return Promise.resolve();
			return new Promise((resolve, reject) => {
				let settled = false;
				let interval = 0;
				let timeout = 0;
				const finish = (error) => {
					if (settled) return;
					settled = true;
					this.conditionChecks.delete(check);
					if (interval) window.clearInterval(interval);
					window.clearTimeout(timeout);
					this.cancelWaits.delete(cancel);
					if (error) reject(error);
					else resolve();
				};
				const cancel = () => finish(new UnspscFlowError("CANCELLED"));
				const check = () => {
					if (serial !== this.serial || this.operationScope !== getCurrentItemScope()) cancel();
					else if (condition()) finish();
				};
				this.cancelWaits.add(cancel);
				this.conditionChecks.add(check);
				if (pollMs) interval = window.setInterval(check, pollMs);
				timeout = window.setTimeout(() => finish(new UnspscFlowError("TIMEOUT")), this.timeoutMs);
				check();
			});
		}
		async cancelModal(serial) {
			const cancel = findUnspscModal()?.querySelector(UNSPSC_SELECTORS.modalCancel);
			if (!cancel || serial !== this.serial || this.operationScope !== getCurrentItemScope()) return;
			try {
				cancel.click();
				await this.waitForCondition(() => !findUnspscModal(), serial);
			} catch {}
		}
		setState(message, tone) {
			this.statusMessage = message;
			this.statusTone = tone;
			this.renderState();
		}
		renderState() {
			if (this.codeInput && this.codeInput.disabled !== this.running) this.codeInput.disabled = this.running;
			if (this.status) {
				if (this.status.textContent !== this.statusMessage) this.status.textContent = this.statusMessage;
				if (this.status.dataset.tone !== this.statusTone) this.status.dataset.tone = this.statusTone;
			}
			const toast = this.ensureToast();
			if (toast.textContent !== this.statusMessage) toast.textContent = this.statusMessage;
			const nextHidden = !this.running;
			if (toast.hidden !== nextHidden) toast.hidden = nextHidden;
		}
		ensureToast() {
			if (this.toast?.isConnected) return this.toast;
			const toast = document.createElement("div");
			toast.className = "km-unspsc-toast";
			toast.dataset.kmUnspscToast = "1";
			toast.hidden = true;
			toast.setAttribute("role", "status");
			toast.setAttribute("aria-live", "polite");
			document.body.appendChild(toast);
			this.toast = toast;
			return toast;
		}
		clearHostRefs() {
			this.host = null;
			this.codeInput = null;
			this.status = null;
			this.nativeValue = null;
		}
		removeHost() {
			for (const host of document.querySelectorAll(QUICK_SELECTOR)) host.remove();
			this.clearHostRefs();
		}
		scheduleSync() {
			if (this.syncTimer) return;
			this.syncTimer = window.setTimeout(() => {
				this.syncTimer = 0;
				this.sync();
				this.resumePending();
			}, UNSPSC_SYNC_DEBOUNCE_MS);
		}
		bindMutationObserver() {
			this.destroyDomObserver = observeUnspscChanges(() => {
				for (const check of [...this.conditionChecks]) check();
				this.scheduleSync();
			});
		}
		injectStyles() {
			injectStyleOnce(STYLE_ID, `
      .km-unspsc-quick{display:flex;align-items:center;gap:7px;width:fit-content;min-height:30px;margin:0 0 5px;padding:4px 7px;border:1px solid #b8c3d3;border-left:3px solid #3d557f;background:#f6f8fb;box-sizing:border-box;font-family:Verdana,Tahoma,sans-serif}
      .km-unspsc-quick-label{color:#3d557f;font-size:10px;font-weight:bold;white-space:nowrap;text-transform:uppercase;letter-spacing:.03em}
      .km-unspsc-quick-input{width:92px;height:23px;padding:2px 6px;border:1px solid #7e8da5;background:#fff;color:#1f2937;box-sizing:border-box;font:bold 12px Verdana,Tahoma,sans-serif;letter-spacing:.05em}
      .km-unspsc-quick-input:focus{outline:2px solid #93b4df;outline-offset:1px;border-color:#3d557f}
      .km-unspsc-quick-input:disabled{background:#e9edf3;color:#52606d}
      .km-unspsc-quick-status{min-width:142px;color:#52606d;font-size:10px;white-space:nowrap}
      .km-unspsc-quick-status[data-tone="busy"]{color:#725400;font-weight:bold}
      .km-unspsc-quick-status[data-tone="success"]{color:#17663a;font-weight:bold}
      .km-unspsc-quick-status[data-tone="error"]{color:#a12622;font-weight:bold}
      body.km-unspsc-running [data-km-unspsc-modal="1"]{visibility:hidden!important;pointer-events:none!important}
      .km-unspsc-toast{position:fixed;z-index:2147483647;top:22px;left:50%;transform:translateX(-50%);padding:10px 16px;border:1px solid #223c66;border-radius:3px;background:#3d557f;color:#fff;box-shadow:0 8px 24px rgba(25,40,65,.25);font:bold 12px Verdana,Tahoma,sans-serif}
      .km-unspsc-toast[hidden]{display:none!important}
    `);
		}
	};
	var app = null;
	var unspscQuickFill = null;
	var ncmAssist = null;
	var alwaysOpenMenuId = null;
	var bootstrapObserver = null;
	var bootstrapCheckTimer = 0;
	var BOOTSTRAP_CHECK_DELAY_MS = 50;
	function unregisterAlwaysOpenMenu() {
		if (alwaysOpenMenuId === null || typeof GM_unregisterMenuCommand !== "function") return;
		GM_unregisterMenuCommand(alwaysOpenMenuId);
		alwaysOpenMenuId = null;
	}
	function syncAlwaysOpenMenu() {
		if (typeof GM_registerMenuCommand !== "function") return;
		unregisterAlwaysOpenMenu();
		const label = getAlwaysOpenMenuLabel(loadSettings().alwaysOpen);
		alwaysOpenMenuId = GM_registerMenuCommand(label, () => {
			const currentSettings = loadSettings();
			saveSettings({
				...currentSettings,
				alwaysOpen: !currentSettings.alwaysOpen
			});
		});
	}
	function handleStorageEvent(event) {
		const storageEvent = event;
		if (storageEvent.key !== null && storageEvent.key !== "km_sin_sidebar_settings_v2") return;
		syncAlwaysOpenMenu();
	}
	function handleSettingsChanged() {
		syncAlwaysOpenMenu();
	}
	function cleanupBootstrapObserver() {
		if (bootstrapObserver) {
			bootstrapObserver.disconnect();
			bootstrapObserver = null;
		}
		if (bootstrapCheckTimer) {
			window.clearTimeout(bootstrapCheckTimer);
			bootstrapCheckTimer = 0;
		}
	}
	function scheduleBootstrapCheck() {
		if (bootstrapCheckTimer) return;
		bootstrapCheckTimer = window.setTimeout(() => {
			bootstrapCheckTimer = 0;
			start();
		}, BOOTSTRAP_CHECK_DELAY_MS);
	}
	function scheduleBootstrapObserver() {
		if (app || bootstrapObserver) return;
		const observeRoot = document.body ?? document.documentElement;
		if (!observeRoot) return;
		bootstrapObserver = new MutationObserver(() => {
			scheduleBootstrapCheck();
		});
		bootstrapObserver.observe(observeRoot, {
			childList: true,
			subtree: true
		});
	}
	function initOrDestroy(instance) {
		try {
			instance.init();
			return instance;
		} catch (error) {
			instance.destroy();
			throw error;
		}
	}
	function start() {
		if (window.location.protocol === "https:" && isSupportedItemPath(window.location.pathname)) {
			if (!unspscQuickFill) unspscQuickFill = initOrDestroy(new UnspscQuickFillApp());
			if (!ncmAssist) ncmAssist = initOrDestroy(new NcmAssistApp());
		}
		if (app) return;
		if (!shouldBootstrapSinSidebar()) {
			scheduleBootstrapObserver();
			return;
		}
		cleanupBootstrapObserver();
		app = initOrDestroy(new SinSidebarApp());
	}
	syncAlwaysOpenMenu();
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
	else start();
	function bindSettingsEvents() {
		globalThis.addEventListener("storage", handleStorageEvent);
		globalThis.addEventListener(SETTINGS_CHANGED_EVENT, handleSettingsChanged);
	}
	function handlePageHide(event) {
		globalThis.removeEventListener("storage", handleStorageEvent);
		globalThis.removeEventListener(SETTINGS_CHANGED_EVENT, handleSettingsChanged);
		document.removeEventListener("DOMContentLoaded", start);
		cleanupBootstrapObserver();
		unregisterAlwaysOpenMenu();
		unspscQuickFill?.destroy();
		ncmAssist?.destroy();
		app?.destroy();
		unspscQuickFill = null;
		ncmAssist = null;
		app = null;
		if (!event.persisted) {
			globalThis.removeEventListener("pagehide", handlePageHide);
			globalThis.removeEventListener("pageshow", handlePageShow);
		}
	}
	function handlePageShow(event) {
		if (!event.persisted) return;
		bindSettingsEvents();
		syncAlwaysOpenMenu();
		start();
	}
	bindSettingsEvents();
	globalThis.addEventListener("pagehide", handlePageHide);
	globalThis.addEventListener("pageshow", handlePageShow);
})();
