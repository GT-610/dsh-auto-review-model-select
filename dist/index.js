// node_modules/.pnpm/@deepseek-ai+cosmokit@1.8.6/node_modules/@deepseek-ai/cosmokit/lib/index.js
/** Return true when a value is `null` or `undefined`. */
function isNullable(value) {
	return value === null || value === void 0;
}
/** Return true for non-array object values. */
function isPlainObject(data) {
	return data && typeof data === "object" && !Array.isArray(data);
}
/** Filter object entries and return a new object. */
function filterKeys(object, filter) {
	return Object.fromEntries(Object.entries(object).filter(([key, value]) => filter(key, value)));
}
/** Map object values while preserving the original key set. */
function mapValues(object, transform) {
	return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, transform(value, key)]));
}
/** Pick selected keys from an object, optionally including `undefined` values. */
function pick(source, keys, forced) {
	if (!keys) return { ...source };
	const result = {};
	for (const key of keys) if (forced || source[key] !== void 0) result[key] = source[key];
	return result;
}
/** Shared config references used by schema validators and plugin runtimes. */
const write = Symbol.for("cosmokit.volatile.write");
function snapshot(value, ancestors = /* @__PURE__ */ new Set()) {
	if (typeof value === "function") throw new TypeError("volatile config cannot contain functions");
	if (value === null || typeof value !== "object") return value;
	if (ancestors.has(value)) throw new TypeError("volatile config cannot contain cycles");
	ancestors.add(value);
	try {
		if (Array.isArray(value)) return Object.freeze(value.map((item) => snapshot(item, ancestors)));
		if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new TypeError("volatile config objects must be plain objects or arrays");
		return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, snapshot(item, ancestors)])));
	} finally {
		ancestors.delete(value);
	}
}
/**
* Create a detached reference containing an immutable copy of the supplied data.
* @param value - validated config data; class instances and functions are unsupported.
* @returns a reference whose value is updated only by its owning runtime.
*/
function createVolatile(value) {
	let current = snapshot(value);
	return Object.freeze({
		get: () => current,
		[write]: (value) => {
			current = value;
		}
	});
}
/**
* Identify references across ESM/CJS copies of the shared library.
* @param value - a parsed config value.
* @returns whether the value implements the shared reference protocol.
*/
function isVolatile(value) {
	return typeof value === "object" && value !== null && write in value;
}
/** Test values using `instanceof` with a `toStringTag` fallback. */
function is(type, value) {
	if (arguments.length === 1) return (value) => is(type, value);
	return type in globalThis && value instanceof globalThis[type] || Object.prototype.toString.call(value).slice(8, -1) === type;
}
function isArrayBufferLike(value) {
	return is("ArrayBuffer", value) || is("SharedArrayBuffer", value);
}
function isArrayBufferSource(value) {
	return isArrayBufferLike(value) || ArrayBuffer.isView(value);
}
/** Binary source detection and base64/hex conversion helpers. */
var Binary;
(function(Binary) {
	Binary.is = isArrayBufferLike;
	Binary.isSource = isArrayBufferSource;
	function fromSource(source) {
		if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
		else return source;
	}
	Binary.fromSource = fromSource;
	function toBase64(source) {
		source = fromSource(source);
		if (typeof Buffer !== "undefined") return Buffer.from(source).toString("base64");
		let binary = "";
		const bytes = new Uint8Array(source);
		for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
		return btoa(binary);
	}
	Binary.toBase64 = toBase64;
	function fromBase64(source) {
		if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "base64"));
		return Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
	}
	Binary.fromBase64 = fromBase64;
	function toHex(source) {
		source = fromSource(source);
		if (typeof Buffer !== "undefined") return Buffer.from(source).toString("hex");
		return Array.from(new Uint8Array(source), (byte) => byte.toString(16).padStart(2, "0")).join("");
	}
	Binary.toHex = toHex;
	function fromHex(source) {
		if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "hex"));
		const hex = source.length % 2 === 0 ? source : source.slice(0, source.length - 1);
		const buffer = [];
		for (let i = 0; i < hex.length; i += 2) buffer.push(parseInt(`${hex[i]}${hex[i + 1]}`, 16));
		return Uint8Array.from(buffer).buffer;
	}
	Binary.fromHex = fromHex;
})(Binary || (Binary = {}));
Binary.fromBase64;
Binary.toBase64;
Binary.fromHex;
Binary.toHex;
/** Deep-clone common JavaScript values while preserving prototypes and cycles. */
function clone(source, refs = /* @__PURE__ */ new Map()) {
	if (!source || typeof source !== "object") return source;
	if (is("Date", source)) return new Date(source.valueOf());
	if (is("RegExp", source)) return new RegExp(source.source, source.flags);
	if (isArrayBufferLike(source)) return source.slice(0);
	if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
	const cached = refs.get(source);
	if (cached) return cached;
	if (Array.isArray(source)) {
		const result = [];
		refs.set(source, result);
		source.forEach((value, index) => {
			result[index] = Reflect.apply(clone, null, [value, refs]);
		});
		return result;
	}
	const result = Object.create(Object.getPrototypeOf(source));
	refs.set(source, result);
	for (const key of Reflect.ownKeys(source)) {
		const descriptor = { ...Reflect.getOwnPropertyDescriptor(source, key) };
		if ("value" in descriptor) descriptor.value = Reflect.apply(clone, null, [descriptor.value, refs]);
		Reflect.defineProperty(result, key, descriptor);
	}
	return result;
}
/**
* Compare values recursively, treating two volatile references as equal regardless of value.
* Strict comparison distinguishes null/undefined, treats opaque objects by identity,
* compares URLs by normalized href, treats array holes as undefined, and considers distinct cyclic structures unequal.
* @param a - first value.
* @param b - second value.
* @param strict - whether to require strict data equality outside volatile references.
* @returns whether the values compare equal.
*/
function deepEqual(a, b, strict) {
	const ancestors = /* @__PURE__ */ new Set();
	function compare(a, b) {
		if (a === b) return true;
		if (isVolatile(a) || isVolatile(b)) return isVolatile(a) && isVolatile(b);
		if (!strict && isNullable(a) && isNullable(b)) return true;
		if (typeof a !== typeof b || typeof a !== "object" || !a || !b) return false;
		if (ancestors.has(a)) return false;
		function check(test, then) {
			return test(a) ? test(b) ? then(a, b) : false : test(b) ? false : void 0;
		}
		ancestors.add(a);
		try {
			return check(Array.isArray, (a, b) => {
				if (a.length !== b.length) return false;
				for (let index = 0; index < a.length; index++) if (!compare(a[index], b[index])) return false;
				return true;
			}) ?? check(is("Date"), (a, b) => a.valueOf() === b.valueOf()) ?? check(is("URL"), (a, b) => a.href === b.href) ?? check(is("RegExp"), (a, b) => a.source === b.source && a.flags === b.flags) ?? check(isArrayBufferLike, (a, b) => {
				if (a.byteLength !== b.byteLength) return false;
				const viewA = new Uint8Array(a);
				const viewB = new Uint8Array(b);
				for (let i = 0; i < viewA.length; i++) if (viewA[i] !== viewB[i]) return false;
				return true;
			}) ?? ((!strict || [a, b].every((value) => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) && Object.keys({
				...a,
				...b
			}).every((key) => compare(a[key], b[key])));
		} finally {
			ancestors.delete(a);
		}
	}
	return compare(a, b);
}
/** Time constants plus parsing and formatting helpers. */
var Time;
(function(Time) {
	Time.millisecond = 1;
	Time.second = 1e3;
	Time.minute = Time.second * 60;
	Time.hour = Time.minute * 60;
	Time.day = Time.hour * 24;
	Time.week = Time.day * 7;
	let timezoneOffset = (/* @__PURE__ */ new Date()).getTimezoneOffset();
	function setTimezoneOffset(offset) {
		timezoneOffset = offset;
	}
	Time.setTimezoneOffset = setTimezoneOffset;
	function getTimezoneOffset() {
		return timezoneOffset;
	}
	Time.getTimezoneOffset = getTimezoneOffset;
	function getDateNumber(date = /* @__PURE__ */ new Date(), offset) {
		if (typeof date === "number") date = new Date(date);
		if (offset === void 0) offset = timezoneOffset;
		return Math.floor((date.valueOf() / Time.minute - offset) / 1440);
	}
	Time.getDateNumber = getDateNumber;
	function fromDateNumber(value, offset) {
		const date = new Date(value * Time.day);
		if (offset === void 0) offset = timezoneOffset;
		return new Date(+date + offset * Time.minute);
	}
	Time.fromDateNumber = fromDateNumber;
	const numeric = /\d+(?:\.\d+)?/.source;
	const timeRegExp = new RegExp(`^${[
		"w(?:eek(?:s)?)?",
		"d(?:ay(?:s)?)?",
		"h(?:our(?:s)?)?",
		"m(?:in(?:ute)?(?:s)?)?",
		"s(?:ec(?:ond)?(?:s)?)?"
	].map((unit) => `(${numeric}${unit})?`).join("")}$`);
	function parseTime(source) {
		const capture = timeRegExp.exec(source);
		if (!capture) return 0;
		return (parseFloat(capture[1]) * Time.week || 0) + (parseFloat(capture[2]) * Time.day || 0) + (parseFloat(capture[3]) * Time.hour || 0) + (parseFloat(capture[4]) * Time.minute || 0) + (parseFloat(capture[5]) * Time.second || 0);
	}
	Time.parseTime = parseTime;
	function parseDate(date) {
		const parsed = parseTime(date);
		if (parsed) date = Date.now() + parsed;
		else if (/^\d{1,2}(:\d{1,2}){1,2}$/.test(date)) date = `${(/* @__PURE__ */ new Date()).toLocaleDateString()}-${date}`;
		else if (/^\d{1,2}-\d{1,2}-\d{1,2}(:\d{1,2}){1,2}$/.test(date)) date = `${(/* @__PURE__ */ new Date()).getFullYear()}-${date}`;
		return date ? new Date(date) : /* @__PURE__ */ new Date();
	}
	Time.parseDate = parseDate;
	function format(ms) {
		const abs = Math.abs(ms);
		if (abs >= Time.day - Time.hour / 2) return Math.round(ms / Time.day) + "d";
		else if (abs >= Time.hour - Time.minute / 2) return Math.round(ms / Time.hour) + "h";
		else if (abs >= Time.minute - Time.second / 2) return Math.round(ms / Time.minute) + "m";
		else if (abs >= Time.second) return Math.round(ms / Time.second) + "s";
		return ms + "ms";
	}
	Time.format = format;
	function toDigits(source, length = 2) {
		return source.toString().padStart(length, "0");
	}
	Time.toDigits = toDigits;
	function template(template, time = /* @__PURE__ */ new Date()) {
		return template.replace("yyyy", time.getFullYear().toString()).replace("yy", time.getFullYear().toString().slice(2)).replace("MM", toDigits(time.getMonth() + 1)).replace("dd", toDigits(time.getDate())).replace("hh", toDigits(time.getHours())).replace("mm", toDigits(time.getMinutes())).replace("ss", toDigits(time.getSeconds())).replace("SSS", toDigits(time.getMilliseconds(), 3));
	}
	Time.template = template;
})(Time || (Time = {}));
// node_modules/.pnpm/@deepseek-ai+schemastery@3.18.4/node_modules/@deepseek-ai/schemastery/lib/index.mjs
const kSchema = Symbol.for("schemastery");
const kValidationError = Symbol.for("ValidationError");
globalThis.__schemastery_index__ ??= 0;
globalThis.__schemastery_refs__ = void 0;
var ValidationError = class extends TypeError {
	options;
	name = "ValidationError";
	constructor(message, options) {
		let prefix = "$";
		for (const segment of options.path || []) if (typeof segment === "string") prefix += "." + segment;
		else if (typeof segment === "number") prefix += "[" + segment + "]";
		else if (typeof segment === "symbol") prefix += `[Symbol(${segment.toString()})]`;
		if (prefix.startsWith(".")) prefix = prefix.slice(1);
		super((prefix === "$" ? "" : `${prefix} `) + message);
		this.options = options;
	}
	static is(error) {
		return !!error?.[kValidationError];
	}
};
Object.defineProperty(ValidationError.prototype, kValidationError, { value: true });
const Schema = function(options) {
	const schema = function(data, options = {}) {
		return Schema.resolve(data, schema, options)[0];
	};
	if (options.refs) {
		const refs = mapValues(options.refs, (options) => new Schema(options));
		const getRef = (uid) => refs[uid];
		for (const key in refs) {
			const options = refs[key];
			options.sKey = getRef(options.sKey);
			options.inner = getRef(options.inner);
			options.list = options.list && options.list.map(getRef);
			options.dict = options.dict && mapValues(options.dict, getRef);
		}
		return refs[options.uid];
	}
	Object.assign(schema, options);
	if (typeof schema.callback === "string") try {
		schema.callback = new Function("return " + schema.callback)();
	} catch {}
	Object.defineProperty(schema, "uid", { value: globalThis.__schemastery_index__++ });
	Object.setPrototypeOf(schema, Schema.prototype);
	schema.meta ||= {};
	schema.toString = schema.toString.bind(schema);
	return schema;
};
Schema.prototype = Object.create(Function.prototype);
Schema.prototype[kSchema] = true;
Object.defineProperty(Schema.prototype, "~standard", { get() {
	return {
		version: 1,
		vendor: "schemastery",
		validate: (value) => {
			try {
				return { value: Schema.resolve(value, this, {})[0] };
			} catch (error) {
				if (ValidationError.is(error)) return { issues: [{
					message: error.message,
					path: error.options.path
				}] };
				throw error;
			}
		}
	};
} });
Schema.ValidationError = ValidationError;
Schema.prototype.toJSON = function toJSON() {
	if (globalThis.__schemastery_refs__) {
		globalThis.__schemastery_refs__[this.uid] ??= JSON.parse(JSON.stringify({ ...this }));
		return this.uid;
	}
	globalThis.__schemastery_refs__ = { [this.uid]: { ...this } };
	globalThis.__schemastery_refs__[this.uid] = JSON.parse(JSON.stringify({ ...this }));
	const result = {
		uid: this.uid,
		refs: globalThis.__schemastery_refs__
	};
	globalThis.__schemastery_refs__ = void 0;
	return result;
};
Schema.prototype.set = function set(key, value) {
	this.dict[key] = value;
	return this;
};
Schema.prototype.push = function push(value) {
	this.list.push(value);
	return this;
};
function mergeDesc(original, messages) {
	const result = typeof original === "string" ? { "": original } : { ...original };
	for (const locale in messages) {
		const value = messages[locale];
		if (value?.$description || value?.$desc) result[locale] = value.$description || value.$desc;
		else if (typeof value === "string") result[locale] = value;
	}
	return result;
}
function getInner(value) {
	return value?.$value ?? value?.$inner;
}
function extractKeys(data) {
	return filterKeys(data ?? {}, (key) => !key.startsWith("$"));
}
Schema.prototype.i18n = function i18n(messages) {
	const schema = Schema(this);
	const desc = mergeDesc(schema.meta.description, messages);
	if (Object.keys(desc).length) schema.meta.description = desc;
	if (schema.dict) schema.dict = mapValues(schema.dict, (inner, key) => {
		return inner.i18n(mapValues(messages, (data) => getInner(data)?.[key] ?? data?.[key]));
	});
	if (schema.list) schema.list = schema.list.map((inner, index) => {
		return inner.i18n(mapValues(messages, (data = {}) => {
			if (Array.isArray(getInner(data))) return getInner(data)[index];
			if (Array.isArray(data)) return data[index];
			return extractKeys(data);
		}));
	});
	if (schema.inner) schema.inner = schema.inner.i18n(mapValues(messages, (data) => {
		if (getInner(data)) return getInner(data);
		return extractKeys(data);
	}));
	if (schema.sKey) schema.sKey = schema.sKey.i18n(mapValues(messages, (data) => data?.$key));
	return schema;
};
Schema.prototype.extra = function extra(key, value) {
	const schema = Schema(this);
	schema.meta = {
		...schema.meta,
		[key]: value
	};
	return schema;
};
for (const key of [
	"required",
	"disabled",
	"collapse",
	"hidden",
	"loose"
]) Object.assign(Schema.prototype, { [key](value = true) {
	const schema = Schema(this);
	schema.meta = {
		...schema.meta,
		[key]: value
	};
	return schema;
} });
Schema.prototype.deprecated = function deprecated() {
	const schema = Schema(this);
	schema.meta.badges ||= [];
	schema.meta.badges.push({
		text: "deprecated",
		type: "danger"
	});
	return schema;
};
Schema.prototype.experimental = function experimental() {
	const schema = Schema(this);
	schema.meta.badges ||= [];
	schema.meta.badges.push({
		text: "experimental",
		type: "warning"
	});
	return schema;
};
Schema.prototype.pattern = function pattern(regexp) {
	const schema = Schema(this);
	const pattern = pick(regexp, ["source", "flags"]);
	schema.meta = {
		...schema.meta,
		pattern
	};
	return schema;
};
Schema.prototype.simplify = function simplify(value) {
	if (isVolatile(value)) value = value.get();
	if (deepEqual(value, this.meta.default, this.type === "dict")) return null;
	if (isNullable(value)) return value;
	if (this.type === "object" || this.type === "dict") {
		const result = {};
		for (const key in value) {
			const item = (this.type === "object" ? this.dict[key] : this.inner)?.simplify(value[key]);
			if (this.type === "dict" || !isNullable(item)) result[key] = item;
		}
		if (deepEqual(result, this.meta.default, this.type === "dict")) return null;
		return result;
	} else if (this.type === "array" || this.type === "tuple") {
		const result = [];
		value.forEach((value, index) => {
			const schema = this.type === "array" ? this.inner : this.list[index];
			const item = schema ? schema.simplify(value) : value;
			result.push(item);
		});
		return result;
	} else if (this.type === "intersect") {
		const result = {};
		for (const item of this.list) Object.assign(result, item.simplify(value));
		return result;
	} else if (this.type === "union") for (const schema of this.list) try {
		Schema.resolve(value, schema, {});
		return schema.simplify(value);
	} catch {}
	return value;
};
Schema.prototype.toString = function toString(inline) {
	return formatters[this.type]?.(this, inline) ?? `Schema<${this.type}>`;
};
Schema.prototype.role = function role(role, extra) {
	const schema = Schema(this);
	schema.meta = {
		...schema.meta,
		role,
		extra
	};
	return schema;
};
for (const key of [
	"default",
	"link",
	"comment",
	"description",
	"max",
	"min",
	"step"
]) Object.assign(Schema.prototype, { [key](value) {
	const schema = Schema(this);
	schema.meta = {
		...schema.meta,
		[key]: value
	};
	return schema;
} });
Schema.prototype.volatile = function volatile() {
	if (this.meta.volatile) throw new TypeError("volatile schema is already wrapped");
	return this.extra("volatile", true);
};
const resolvers = {};
const checkedVolatile = Symbol("checked-volatile-schema");
function validateVolatileSchema(schema, path = [], blocked = false, seen = /* @__PURE__ */ new Map()) {
	const states = seen.get(schema) ?? /* @__PURE__ */ new Set();
	if (states.has(blocked)) return;
	states.add(blocked);
	seen.set(schema, states);
	if (schema.meta?.volatile && blocked) throw new ValidationError("volatile fields require a fixed object path without an enclosing volatile field", { path });
	const nested = blocked || !!schema.meta?.volatile;
	if (schema.dict) for (const [key, child] of Object.entries(schema.dict)) validateVolatileSchema(child, [...path, key], nested, seen);
	if (schema.sKey) validateVolatileSchema(schema.sKey, [...path, "<key>"], true, seen);
	if (schema.inner && (schema.type !== "lazy" || schema.inner[kSchema])) validateVolatileSchema(schema.inner, [...path, "*"], true, seen);
	if (schema.list) for (let index = 0; index < schema.list.length; index++) validateVolatileSchema(schema.list[index], [...path, String(index)], true, seen);
}
Schema.extend = function extend(type, resolve) {
	resolvers[type] = resolve;
};
Schema.resolve = function resolve(data, schema, options = {}, strict = false) {
	if (!schema) return [data];
	if (!options[checkedVolatile]) {
		validateVolatileSchema(schema, options.path);
		options = {
			...options,
			[checkedVolatile]: true
		};
	}
	if (schema.meta?.volatile) {
		const inner = Schema(schema);
		inner.meta = {
			...schema.meta,
			volatile: false
		};
		const [value, adapted] = Schema.resolve(data, inner, options, strict);
		try {
			return [createVolatile(value), adapted];
		} catch (error) {
			throw new ValidationError(error instanceof Error ? error.message : String(error), options);
		}
	}
	if (options.ignore?.(data, schema)) return [data];
	if (isNullable(data) && schema.type !== "lazy") {
		if (schema.meta.required) throw new ValidationError(`missing required value`, options);
		let current = schema;
		let fallback = schema.meta.default;
		while (current?.type === "intersect" && isNullable(fallback)) {
			current = current.list[0];
			fallback = current?.meta.default;
		}
		if (isNullable(fallback)) return [data];
		data = clone(fallback);
	}
	const callback = resolvers[schema.type];
	if (!callback) throw new ValidationError(`unsupported type "${schema.type}"`, options);
	try {
		return callback(data, schema, options, strict);
	} catch (error) {
		if (!schema.meta.loose) throw error;
		return [schema.meta.default];
	}
};
Schema.from = function from(source) {
	if (isNullable(source)) return Schema.any();
	else if ([
		"string",
		"number",
		"boolean"
	].includes(typeof source)) return Schema.const(source).required();
	else if (source[kSchema]) return source;
	else if (typeof source === "function") switch (source) {
		case String: return Schema.string().required();
		case Number: return Schema.number().required();
		case Boolean: return Schema.boolean().required();
		case Function: return Schema.function().required();
		default: return Schema.is(source).required();
	}
	else throw new TypeError(`cannot infer schema from ${source}`);
};
Schema.lazy = function lazy(builder) {
	const toJSON = () => {
		if (!schema.inner[kSchema]) {
			schema.inner = schema.builder();
			schema.inner.meta = {
				...schema.meta,
				...schema.inner.meta
			};
		}
		return schema.inner.toJSON();
	};
	const schema = new Schema({
		type: "lazy",
		builder,
		inner: { toJSON }
	});
	return schema;
};
Schema.natural = function natural() {
	return Schema.number().step(1).min(0);
};
Schema.percent = function percent() {
	return Schema.number().step(.01).min(0).max(1).role("slider");
};
Schema.date = function date() {
	return Schema.union([Schema.is(Date), Schema.transform(Schema.string().role("datetime"), (value, options) => {
		const date = new Date(value);
		if (isNaN(+date)) throw new ValidationError(`invalid date "${value}"`, options);
		return date;
	}, true)]);
};
Schema.regExp = function regExp(flag = "") {
	return Schema.union([Schema.is(RegExp), Schema.transform(Schema.string().role("regexp", { flag }), (value, options) => {
		try {
			return new RegExp(value, flag);
		} catch (e) {
			throw new ValidationError(e.message, options);
		}
	}, true)]);
};
Schema.arrayBuffer = function arrayBuffer(encoding) {
	return Schema.union([
		Schema.is(ArrayBuffer),
		Schema.is(SharedArrayBuffer),
		Schema.transform(Schema.any(), (value, options) => {
			if (Binary.isSource(value)) return Binary.fromSource(value);
			throw new ValidationError(`expected ArrayBufferSource but got ${value}`, options);
		}, true),
		...encoding ? [Schema.transform(Schema.string(), (value, options) => {
			try {
				return encoding === "base64" ? Binary.fromBase64(value) : Binary.fromHex(value);
			} catch (e) {
				throw new ValidationError(e.message, options);
			}
		}, true)] : []
	]);
};
Schema.extend("lazy", (data, schema, options, strict) => {
	if (!schema.inner[kSchema]) {
		schema.inner = schema.builder();
		schema.inner.meta = {
			...schema.meta,
			...schema.inner.meta
		};
		validateVolatileSchema(schema.inner, options.path, true);
	}
	return Schema.resolve(data, schema.inner, options, strict);
});
Schema.extend("any", (data) => {
	return [data];
});
Schema.extend("never", (data, _, options) => {
	throw new ValidationError(`expected nullable but got ${data}`, options);
});
Schema.extend("const", (data, { value }, options) => {
	if (deepEqual(data, value)) return [value];
	throw new ValidationError(`expected ${value} but got ${data}`, options);
});
function checkWithinRange(data, meta, description, options, skipMin = false) {
	const { max = Infinity, min = -Infinity } = meta;
	if (data > max) throw new ValidationError(`expected ${description} <= ${max} but got ${data}`, options);
	if (data < min && !skipMin) throw new ValidationError(`expected ${description} >= ${min} but got ${data}`, options);
}
Schema.extend("string", (data, { meta }, options) => {
	if (typeof data !== "string") throw new ValidationError(`expected string but got ${data}`, options);
	if (meta.pattern) {
		const regexp = new RegExp(meta.pattern.source, meta.pattern.flags);
		if (!regexp.test(data)) throw new ValidationError(`expect string to match regexp ${regexp}`, options);
	}
	checkWithinRange(data.length, meta, "string length", options);
	return [data];
});
function decimalShift(data, digits) {
	const str = data.toString();
	if (str.includes("e")) return data * Math.pow(10, digits);
	const index = str.indexOf(".");
	if (index === -1) return data * Math.pow(10, digits);
	const frac = str.slice(index + 1);
	const integer = str.slice(0, index);
	if (frac.length <= digits) return +(integer + frac.padEnd(digits, "0"));
	return +(integer + frac.slice(0, digits) + "." + frac.slice(digits));
}
function isMultipleOf(data, min, step) {
	step = Math.abs(step);
	if (!/^\d+\.\d+$/.test(step.toString())) return (data - min) % step === 0;
	const index = step.toString().indexOf(".");
	const digits = step.toString().slice(index + 1).length;
	return Math.abs(decimalShift(data, digits) - decimalShift(min, digits)) % decimalShift(step, digits) === 0;
}
Schema.extend("number", (data, { meta }, options) => {
	if (typeof data !== "number") throw new ValidationError(`expected number but got ${data}`, options);
	checkWithinRange(data, meta, "number", options);
	const { step } = meta;
	if (step && !isMultipleOf(data, meta.min ?? 0, step)) throw new ValidationError(`expected number multiple of ${step} but got ${data}`, options);
	return [data];
});
Schema.extend("boolean", (data, _, options) => {
	if (typeof data === "boolean") return [data];
	throw new ValidationError(`expected boolean but got ${data}`, options);
});
Schema.extend("bitset", (data, { bits, meta }, options) => {
	let value = 0, keys = [];
	if (typeof data === "number") {
		value = data;
		for (const key in bits) if (data & bits[key]) keys.push(key);
	} else if (Array.isArray(data)) {
		keys = data;
		for (const key of keys) {
			if (typeof key !== "string") throw new ValidationError(`expected string but got ${key}`, options);
			if (key in bits) value |= bits[key];
		}
	} else throw new ValidationError(`expected number or array but got ${data}`, options);
	if (value === meta.default) return [value];
	return [value, keys];
});
Schema.extend("function", (data, _, options) => {
	if (typeof data === "function") return [data];
	throw new ValidationError(`expected function but got ${data}`, options);
});
Schema.extend("is", (data, { constructor }, options) => {
	if (typeof constructor === "function") {
		if (data instanceof constructor) return [data];
		throw new ValidationError(`expected ${constructor.name} but got ${data}`, options);
	} else {
		if (isNullable(data)) throw new ValidationError(`expected ${constructor} but got ${data}`, options);
		let prototype = Object.getPrototypeOf(data);
		while (prototype) {
			if (prototype.constructor?.name === constructor) return [data];
			prototype = Object.getPrototypeOf(prototype);
		}
		throw new ValidationError(`expected ${constructor} but got ${data}`, options);
	}
});
function property(data, key, schema, options) {
	try {
		const [value, adapted] = Schema.resolve(data[key], schema, {
			...options,
			path: [...options.path || [], key]
		});
		if (adapted !== void 0) data[key] = adapted;
		return value;
	} catch (e) {
		if (!options?.autofix) throw e;
		delete data[key];
		return schema.meta.volatile ? createVolatile(schema.meta.default) : schema.meta.default;
	}
}
Schema.extend("array", (data, { inner, meta }, options) => {
	if (!Array.isArray(data)) throw new ValidationError(`expected array but got ${data}`, options);
	checkWithinRange(data.length, meta, "array length", options, !isNullable(inner.meta.default));
	return [data.map((_, index) => property(data, index, inner, options))];
});
Schema.extend("dict", (data, { inner, sKey }, options, strict) => {
	if (!isPlainObject(data)) throw new ValidationError(`expected object but got ${data}`, options);
	const result = {};
	for (const key in data) {
		let rKey;
		try {
			rKey = Schema.resolve(key, sKey, options)[0];
		} catch (error) {
			if (strict) continue;
			throw error;
		}
		result[rKey] = property(data, key, inner, options);
		data[rKey] = data[key];
		if (key !== rKey) delete data[key];
	}
	return [result];
});
Schema.extend("tuple", (data, { list }, options, strict) => {
	if (!Array.isArray(data)) throw new ValidationError(`expected array but got ${data}`, options);
	const result = list.map((inner, index) => property(data, index, inner, options));
	if (strict) return [result];
	result.push(...data.slice(list.length));
	return [result];
});
function merge(result, data) {
	for (const key in data) {
		if (key in result) continue;
		result[key] = data[key];
	}
}
Schema.extend("object", (data, { dict }, options, strict) => {
	if (!isPlainObject(data)) throw new ValidationError(`expected object but got ${data}`, options);
	const result = {};
	for (const key in dict) {
		const value = property(data, key, dict[key], options);
		if (!isNullable(value) || key in data) result[key] = value;
	}
	if (!strict) merge(result, data);
	return [result];
});
Schema.extend("union", (data, { list, toString }, options, strict) => {
	const messages = [];
	for (const inner of list) try {
		return Schema.resolve(data, inner, options, strict);
	} catch (error) {
		messages.push(error);
	}
	throw new ValidationError(`expected ${toString()} but got ${JSON.stringify(data)}`, options);
});
Schema.extend("intersect", (data, { list, toString }, options, strict) => {
	if (!list.length) return [data];
	let result;
	for (const inner of list) {
		const value = Schema.resolve(data, inner, options, true)[0];
		if (isNullable(value)) continue;
		if (isNullable(result)) result = value;
		else if (typeof result !== typeof value) throw new ValidationError(`expected ${toString()} but got ${JSON.stringify(data)}`, options);
		else if (typeof value === "object") merge(result ??= {}, value);
		else if (result !== value) throw new ValidationError(`expected ${toString()} but got ${JSON.stringify(data)}`, options);
	}
	if (!strict && isPlainObject(data)) merge(result, data);
	return [result];
});
Schema.extend("transform", (data, { inner, callback, preserve }, options) => {
	const [result, adapted = data] = Schema.resolve(data, inner, options, true);
	if (preserve) return [callback(result)];
	else return [callback(result), callback(adapted)];
});
const formatters = {};
function defineMethod(name, keys, format) {
	formatters[name] = format;
	Object.assign(Schema, { [name](...args) {
		const schema = new Schema({ type: name });
		keys.forEach((key, index) => {
			switch (key) {
				case "sKey":
					schema.sKey = args[index] ?? Schema.string();
					break;
				case "inner":
					schema.inner = Schema.from(args[index]);
					break;
				case "list":
					schema.list = args[index].map(Schema.from);
					break;
				case "dict":
					schema.dict = mapValues(args[index], Schema.from);
					break;
				case "bits":
					schema.bits = {};
					for (const key in args[index]) {
						if (typeof args[index][key] !== "number") continue;
						schema.bits[key] = args[index][key];
					}
					break;
				case "callback": {
					const callback = schema.callback = args[index];
					callback["toJSON"] ||= () => callback.toString();
					break;
				}
				case "constructor": {
					const constructor = schema.constructor = args[index];
					if (typeof constructor === "function") constructor["toJSON"] ||= () => constructor["name"];
					break;
				}
				default: schema[key] = args[index];
			}
		});
		if (name === "object" || name === "dict") schema.meta.default = {};
		else if (name === "array" || name === "tuple") schema.meta.default = [];
		else if (name === "bitset") schema.meta.default = 0;
		return schema;
	} });
}
defineMethod("is", ["constructor"], ({ constructor }) => {
	if (typeof constructor === "function") return constructor.name;
	else return constructor;
});
defineMethod("any", [], () => "any");
defineMethod("never", [], () => "never");
defineMethod("const", ["value"], ({ value }) => typeof value === "string" ? JSON.stringify(value) : value);
defineMethod("string", [], () => "string");
defineMethod("number", [], () => "number");
defineMethod("boolean", [], () => "boolean");
defineMethod("bitset", ["bits"], () => "bitset");
defineMethod("function", [], () => "function");
defineMethod("array", ["inner"], ({ inner }) => `${inner.toString(true)}[]`);
defineMethod("dict", ["inner", "sKey"], ({ inner, sKey }) => `{ [key: ${sKey.toString()}]: ${inner.toString()} }`);
defineMethod("tuple", ["list"], ({ list }) => `[${list.map((inner) => inner.toString()).join(", ")}]`);
defineMethod("object", ["dict"], ({ dict }) => {
	if (Object.keys(dict).length === 0) return "{}";
	return `{ ${Object.entries(dict).map(([key, inner]) => {
		return `${key}${inner.meta.required ? "" : "?"}: ${inner.toString()}`;
	}).join(", ")} }`;
});
defineMethod("union", ["list"], ({ list }, inline) => {
	const result = list.map(({ toString: format }) => format()).join(" | ");
	return inline ? `(${result})` : result;
});
defineMethod("intersect", ["list"], ({ list }) => {
	return `${list.map((inner) => inner.toString(true)).join(" & ")}`;
});
defineMethod("transform", [
	"inner",
	"callback",
	"preserve"
], ({ inner }, isInner) => inner.toString(isInner));
/** Legal risk classes of the reviewer protocol. */
const RISKS = [
	"low",
	"medium",
	"high"
];
/**
* Appended to the 0.4.0 JSON reviewer's system prompt. It repeats the format
* contract at the end of the system text, where models weight it most.
*/
const HINT = `FORMAT REMINDER (authoritative): reply with exactly one JSON object and nothing else — no prose, no Markdown, no code fence. Valid shapes: {"risk":"low","decision":"allow"}, {"risk":"medium","decision":"allow"}, {"risk":"medium","decision":"deny"}, {"risk":"high","decision":"deny"}. A "reason" is allowed only with "deny".`;
/** Follow-up user message used for a single protocol-retry attempt. */
const REPAIR_INSTRUCTION = `FORMAT CORRECTION: the previous reply was not a single JSON object in the required shape. Review the same pending tool call again and answer with exactly one JSON object and nothing else. No prose, no Markdown, no code fence.`;
/** Whether one parsed value is a plain object record. */
function isRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
/** Parse one text as JSON, returning `undefined` instead of throwing. */
function tryParse(text) {
	try {
		return JSON.parse(text);
	} catch {
		return;
	}
}
/**
* Collect every balanced JSON object/array embedded in free text.
* @param text - arbitrary model output.
* @returns each syntactically valid value, in order of appearance.
*/
function jsonCandidates(text) {
	const source = text;
	const found = [];
	for (let start = 0; start < source.length; start += 1) {
		const opener = source[start];
		if (opener !== "{" && opener !== "[") continue;
		let depth = 0;
		let inString = false;
		let escaped = false;
		let end = -1;
		for (let index = start; index < source.length; index += 1) {
			const char = source[index];
			if (inString) {
				if (escaped) escaped = false;
				else if (char === "\\") escaped = true;
				else if (char === "\"") inString = false;
				continue;
			}
			if (char === "\"") {
				inString = true;
				continue;
			}
			if (char === "{" || char === "[") depth += 1;
			else if (char === "}" || char === "]") {
				depth -= 1;
				if (depth === 0) {
					end = index;
					break;
				}
			}
		}
		if (end === -1) continue;
		const value = tryParse(source.slice(start, end + 1));
		if (value !== void 0) found.push(value);
	}
	return found;
}
/**
* Coerce one parsed value into a legal decision.
*
* Contradictory pairs are resolved fail-closed rather than rejected: `high +
* allow` becomes a `high` denial, and `low + deny` keeps the denial while
* moving it to `medium` (the protocol has no legal `low + deny`). An `allow`
* never keeps a `reason`.
*
* @param value - one candidate value.
* @returns the canonical decision, or `undefined` when the value is unusable.
*/
function canonicalize(value) {
	if (!isRecord(value)) return void 0;
	const risk = typeof value.risk === "string" ? value.risk.trim().toLowerCase() : "";
	const decision = typeof value.decision === "string" ? value.decision.trim().toLowerCase() : "";
	if (!RISKS.includes(risk)) return void 0;
	if (decision !== "allow" && decision !== "deny") return void 0;
	const reason = typeof value.reason === "string" ? value.reason.trim() : "";
	if (decision === "allow") {
		if (risk === "high") return {
			risk: "high",
			decision: "deny",
			reason: reason === "" ? "A high-risk action cannot be allowed automatically." : reason
		};
		return {
			risk,
			decision: "allow"
		};
	}
	return {
		risk: risk === "low" ? "medium" : risk,
		decision: "deny",
		...reason === "" ? {} : { reason }
	};
}
/**
* Read the reviewer decision out of one arbitrary model reply.
* @param text - complete text (or tool-call arguments) the reviewer produced.
* @returns the decision or why it could not be read.
*/
function parseDecisionLoose(text) {
	const source = text.trim();
	if (source === "") return {
		ok: false,
		detail: "the reviewer returned no text"
	};
	const direct = canonicalize(tryParse(source));
	if (direct !== void 0) return {
		ok: true,
		decision: direct
	};
	const candidates = jsonCandidates(source);
	for (let index = candidates.length - 1; index >= 0; index -= 1) {
		const decision = canonicalize(candidates[index]);
		if (decision !== void 0) return {
			ok: true,
			decision
		};
	}
	return {
		ok: false,
		detail: "no risk/decision object with a legal shape was found"
	};
}
/**
* Build the fail-closed replacement used when no decision can be recovered.
*
* `medium + deny` is deliberate: under the `ask` approval policy the gate turns
* a denial into an approval prompt, so the call degrades to a human decision
* instead of a hard failure. Under `never` it stays a final denial.
*
* @param detail - why the reply was unusable; shown to the user.
* @returns a legal decision object.
*/
function fallbackDecision(detail) {
	return {
		risk: "medium",
		decision: "deny",
		reason: `Auto review could not read a valid decision (${detail}). Approve this call manually if it is safe.`
	};
}
/** Longest provider message carried into a fallback reason. */
const FAILURE_DETAIL_MAX = 200;
/**
* Describe one provider failure for the fallback reason.
*
* The gate keeps the original failure to itself: it logs the message and turns
* the call into `AUTO_REVIEW_FAILED`. Once that failure becomes an approval
* prompt instead, this is the only place the reason the reviewer never answered
* survives, so a quota or a dropped connection is named rather than guessed at.
*
* @param finish - the terminal chunk carrying the failure.
* @returns a short description, capped so the prompt stays readable.
*/
function failureDetail(finish) {
	const failure = finish.reason.failure;
	if (failure === null || typeof failure !== "object") return "the reviewer request failed";
	const { code, message } = failure;
	const parts = [code, message].filter((part) => typeof part === "string").map((part) => part.replace(/\s+/g, " ").trim()).filter((part) => part !== "");
	if (parts.length === 0) return "the reviewer request failed";
	const detail = `the reviewer request failed: ${parts.join(": ")}`;
	return detail.length <= FAILURE_DETAIL_MAX ? detail : `${detail.slice(0, 199)}…`;
}
/**
* Drain one reviewer stream, forwarding reasoning and usage while buffering the
* parts the protocol rejects.
* @param stream - upstream chunks.
* @returns the buffered text, tool-call arguments, highest block index, and finish chunk.
*/
async function* tee(stream) {
	let text = "";
	let toolArguments = "";
	let index = -1;
	let finish;
	for await (const chunk of stream) {
		switch (chunk.type) {
			case "finish":
				finish = chunk;
				break;
			case "usage":
				yield chunk;
				continue;
			case "reasoning-delta":
				index = Math.max(index, chunk.index);
				yield chunk;
				continue;
			case "block-start":
				if (chunk.blockType === "reasoning") {
					index = Math.max(index, chunk.index);
					yield chunk;
				}
				continue;
			case "block-end":
				if (chunk.block.type === "reasoning") {
					index = Math.max(index, chunk.index);
					yield chunk;
				}
				continue;
			case "text-delta":
				index = Math.max(index, chunk.index);
				text += chunk.text;
				continue;
			case "tool-call-delta":
				index = Math.max(index, chunk.index);
				toolArguments += chunk.argumentsDelta;
				continue;
			default: continue;
		}
		break;
	}
	return {
		text,
		toolArguments,
		index,
		finish
	};
}
/**
* End the stream the way the protocol requires: one text block holding the
* decision, then a synthetic `stop`. `index` is the highest block index already
* forwarded, so the text block never reuses a reasoning block's index.
* @param decision - the decision to emit.
* @param index - highest index already yielded, or -1 when nothing was.
* @returns the two terminal chunks.
*/
function* settle(decision, index) {
	yield {
		type: "text-delta",
		index: index + 1,
		text: JSON.stringify(decision)
	};
	yield {
		type: "finish",
		reason: { kind: "stop" }
	};
}
/**
* Wrap one reviewer stream in the repair protocol.
*
* An `aborted` finish passes through untouched: it is the caller's own
* cancellation, and answering it with an approval prompt would arrive after the
* turn was already dropped.
*
* Every other finish yields a decision. An `error` finish is a provider failure
* rather than a protocol failure — there is no reply to read and no format to
* correct — so it spends no retry and settles through the same `fallback` as an
* unreadable reply. Anything else is re-read: the decision is recovered,
* optionally retried with a correction message, and emitted as one text block
* followed by `stop`.
*
* @param upstream - the reviewer's raw chunk stream.
* @param options - repair controls.
* @returns the normalized chunk stream.
*/
function createReviewStream(upstream, options = {}) {
	const retry = Number.isFinite(options.retry) ? Math.max(0, Math.trunc(options.retry)) : 0;
	const fallback = options.fallback === "fail" ? "fail" : "deny";
	const attempt = typeof options.attempt === "function" ? options.attempt : void 0;
	return (async function* normalize() {
		const first = yield* tee(upstream);
		if (first.finish === void 0) throw new Error("auto-review: the reviewer stream ended without a finish chunk");
		const kind = first.finish.reason.kind;
		if (kind === "aborted") {
			yield first.finish;
			return;
		}
		if (kind === "error") {
			if (fallback === "fail") {
				yield first.finish;
				return;
			}
			yield* settle(fallbackDecision(failureDetail(first.finish)), first.index);
			return;
		}
		let source = first.text.trim() === "" ? first.toolArguments : first.text;
		let parsed = parseDecisionLoose(source);
		let highest = first.index;
		let finish = first.finish;
		if (attempt !== void 0) for (let tries = 0; !parsed.ok && tries < retry; tries += 1) {
			let retryStream;
			try {
				retryStream = await attempt();
			} catch {
				break;
			}
			const next = yield* tee(retryStream);
			highest = Math.max(highest, next.index);
			if (next.finish === void 0) break;
			const nextKind = next.finish.reason.kind;
			if (nextKind === "aborted") {
				yield next.finish;
				return;
			}
			if (nextKind === "error") {
				if (fallback === "fail") {
					yield next.finish;
					return;
				}
				yield* settle(fallbackDecision(failureDetail(next.finish)), highest);
				return;
			}
			finish = next.finish;
			source = next.text.trim() === "" ? next.toolArguments : next.text;
			parsed = parseDecisionLoose(source);
		}
		if (!parsed.ok) {
			if (fallback === "fail") {
				yield finish;
				return;
			}
			parsed = {
				ok: true,
				decision: fallbackDecision(parsed.detail)
			};
		}
		yield* settle(parsed.decision, highest);
	})();
}
// src/reason.ts
/**
* Rejection-reason capture for the approval seam.
*
* The approval vocabulary is closed: an answerer returns `allowed-once`,
* `rejected`, `cancelled`, or `unavailable`, and `dsh-tools` turns `rejected`
* into the model-visible error `the user rejected tool "<name>"`. No field
* carries a sentence, so a rejection reaches the model as a bare "no" and the
* next step is a guess about why.
*
* This module builds the pieces that recover the missing sentence: the
* follow-up question the Host asks a human after a rejection, the reason it
* reads back out of the answer batch, and the context message it injects into
* the agent's next step. The question also quotes the reason the approval
* request itself carried, because the card that showed it is gone by then and a
* rejection that confirmed an automatic decision should not lose it. Everything
* here is data in, data out — no Cordis, no timers, no model — so the wording,
* the quoting, and the answer reading are unit-testable.
*
* The module is package-internal: the package exports only `index.ts`, so the
* symbols here are exported for the unit tests, not for consumers.
*
* @module dsh-auto-review-model-select/reason
*/
/**
* Producer identity of a rejection reason. It doubles as the injected context's
* source kind and as the question id the answer batch echoes back: the two
* namespaces are unrelated, and one value keeps `grep` over a session log simple.
*/
const REASON_ID = "rejection-reason";
/** Longest user-supplied reason carried into the model-facing notice. */
const REASON_MAX_CHARS = 1200;
/**
* Longest notice account. The harness bounds a `notice` summary so a durable
* one-line row stays one line; callers passing more get it ellipsized anyway,
* and matching the bound here keeps the stored value equal to the rendered one.
*/
const SUMMARY_MAX_CHARS = 120;
/** The standing explanation of what the answer does, shown under every question. */
const REJECTION_DETAIL = "你的理由会进入模型下一步的上下文，而不是让模型猜你的意图。";
/**
* Build the question shown right after a tool call is rejected.
*
* The copy is Chinese only: the Host has no access to the browser's language
* preference, and guessing it from the conversation would be a heuristic that
* fails exactly where it matters. One language is honest about that; the text
* lives in this one place for anyone who needs it in another.
*
* When the approval request carried a reason, the card quotes it above the
* standing explanation: the approval card that showed it has been taken down by
* now, and a human who just confirmed an automatic denial should be able to
* reread that reason instead of retyping it from memory.
*
* @param toolName - tool whose call was rejected.
* @param askerReason - reason the approval request carried, if any.
* @returns the single question the answer batch carries.
*/
function rejectionQuestion(toolName, askerReason) {
	return {
		id: REASON_ID,
		question: `为什么拒绝这次 ${toolName} 调用？（可留空跳过）`,
		detail: rejectionDetail(askerReason)
	};
}
/**
* Build the supporting copy: the asker's reason quoted above the standing note.
* @param askerReason - reason the approval request carried, if any.
* @returns Markdown rendered under the question.
*/
function rejectionDetail(askerReason) {
	if (askerReason === void 0) return REJECTION_DETAIL;
	return [
		"这次审批给出的理由：",
		"",
		...quoteOf(askerReason),
		"",
		REJECTION_DETAIL
	].join("\n");
}
/**
* Render one reason as a Markdown blockquote, one marker per line.
*
* The detail is rendered as Markdown: an unprefixed line would end the quote at
* the reason's first line break, and a bare empty line would split it in two.
*
* @param text - the quoted reason, already cleaned.
* @returns the blockquote's lines.
*/
function quoteOf(text) {
	return text.split("\n").map((line) => line === "" ? ">" : `> ${line}`);
}
/** Cut one reason to the stored bound, keeping the ellipsis inside it. */
function clamp(text, max) {
	return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
/** Normalize free text: one line-break form, no control characters from a paste. */
function clean(text) {
	return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\r\n?/g, "\n").trim();
}
/** Locales the quoted copy prefers, in order: this plugin's own copy is Chinese. */
const QUOTE_LOCALES = ["zh", "en"];
/**
* Longest asker reason quoted above the answer field. It shares the answer's
* bound: the card shows one paragraph beside the answer, not a page.
*/
const QUOTED_REASON_MAX_CHARS = REASON_MAX_CHARS;
/** Read one candidate reason, normalized; blank or control-only text is no reason. */
function cleanedOf(value) {
	if (typeof value !== "string") return void 0;
	const text = clean(value);
	return text === "" ? void 0 : text;
}
/**
* Read the localized copy the approval card showed, if the asker offered one.
*
* Each candidate is cleaned before it is accepted. A whitespace-only or
* control-only Chinese copy is not a reason, and letting it through would
* shadow the English copy and the audited sentence behind it.
*/
function displayCopyOf(display) {
	if (display === null || typeof display !== "object") return void 0;
	const copy = display;
	for (const locale of QUOTE_LOCALES) {
		const value = cleanedOf(copy[locale]);
		if (value !== void 0) return value;
	}
}
/**
* Read the reason an approval request carried, in the form its card showed it.
*
* The approval card renders `displayReason` when present and `reason` otherwise,
* so the quote follows the same preference; a request that carried neither is
* quoted as nothing. The browser resolves the locale and the Host has none, so
* the Chinese copy is chosen because this plugin's question is Chinese too —
* half a card in one language reads worse than a quote that matches the copy
* around it — and English is the locale every asker provides.
*
* Every candidate is cleaned before the next one is tried, so a blank or
* control-only copy never wins the fallback; the chosen reason is then bounded
* like the human's own answer. One paragraph is what the card can show beside
* the answer field, and a pasted control character is not worth a broken
* layout.
*
* @param request - the approval request the follow-up question is about.
* @returns the reason to quote, or `undefined` when the asker supplied none.
*/
function askerReasonOf(request) {
	const quoted = displayCopyOf(request.displayReason) ?? cleanedOf(request.reason);
	return quoted === void 0 ? void 0 : clamp(quoted, QUOTED_REASON_MAX_CHARS);
}
/**
* Read the human's typed reason out of one answer batch.
*
* The question offers no options, so the answer is the batch's `custom` text
* for this question id; an empty or skipped answer, a malformed batch, and a
* batch naming another question all count as "no reason".
*
* @param answer - the value the asker resolved with.
* @returns the typed reason, or `undefined` when the human skipped.
*/
function reasonOf(answer) {
	if (answer === null || typeof answer !== "object") return void 0;
	const items = answer.answers;
	if (!Array.isArray(items)) return void 0;
	const item = items.find((candidate) => candidate?.id === REASON_ID);
	if (item === void 0 || typeof item !== "object") return void 0;
	const custom = item.custom;
	if (typeof custom !== "string") return void 0;
	const text = clean(custom);
	if (text === "") return void 0;
	return clamp(text, REASON_MAX_CHARS);
}
/**
* Build the one-line account recorded with the injected context.
* @param toolName - rejected tool.
* @param reason - the human's reason.
* @returns a summary within the harness bound.
*/
function rejectionSummary(toolName, reason) {
	return clamp(`User rejected ${toolName}: ${reason.replace(/\s+/g, " ").trim()}`, SUMMARY_MAX_CHARS);
}
/**
* Build the model-facing text of one rejection reason.
*
* The tool error the gate produces already says the call was rejected, so this
* text spends its tokens on the part the error cannot carry: the reason, and
* what to do with it. It explicitly tells the model not to retry the rejected
* action and not to ask for the reason again, because both are the failure
* modes a bare rejection invites.
*
* @param toolName - rejected tool.
* @param reason - the human's reason, verbatim.
* @returns the text block content.
*/
function rejectionNotice(toolName, reason) {
	return [
		`The user rejected this ${toolName} call and wrote the reason below.`,
		"",
		reason,
		"",
		"Treat it as their guidance for the rest of this turn: change the approach instead of retrying the rejected action,",
		"and do not ask them to repeat the reason."
	].join("\n");
}
/**
* Build the context message injected into the agent's next step.
*
* The source is this plugin's own kind and a `notice` form: one thing just
* happened, it supersedes nothing, and the harness records it as model-facing
* context rather than as a user turn that could start a new request.
*
* @param toolName - rejected tool.
* @param reason - the human's reason.
* @param id - fresh message identity.
* @returns the message handed to `agent.inject()`.
*/
function createRejectionMessage(toolName, reason, id) {
	return {
		id,
		role: "user",
		content: [{
			type: "text",
			text: rejectionNotice(toolName, reason)
		}],
		source: {
			kind: REASON_ID,
			form: "notice",
			summary: rejectionSummary(toolName, reason)
		}
	};
}
// src/version.ts
/**
* DSH release boundary for Auto review ownership.
*
* DSH 0.4.1 replaced the per-call JSON gate with its own verdict-tool review,
* judging rules, and auxiliary-model selection. From that release on this
* plugin leaves the review request alone instead of rerouting it after DSH has
* prepared its policy and route.
*
* @module dsh-auto-review-model-select/version
*/
/** Whether a DSH version is 0.4.1 or later (prereleases included). */
function isNativeAutoReviewRelease(version) {
	if (typeof version !== "string") return false;
	const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
	if (match === null) return false;
	const major = Number(match[1]);
	const minor = Number(match[2]);
	const patch = Number(match[3]);
	return major > 0 || minor > 4 || minor === 4 && patch >= 1;
}
// src/index.ts
/**
* Auto review model selection, output repair, and rejection reasons for
* DeepSeek Harness.
*
* The shipped Auto review gate decides the reviewer route from the Session's
* latest `request/header`, so the reviewer always inherits the main model, and
* it reads the reply with a closed JSON protocol a general-purpose model
* regularly breaks. This plugin listens on the `llm/stream` waterfall:
*
* - it may re-dispatch only the `auto-review` request to a configured
*   provider/model (the waterfall cannot mutate a request in place, and the
*   gate's request is deep-frozen, so a fresh dispatch is the only way);
* - it hardens the reviewer's system prompt with a final format reminder;
* - it normalizes the reply stream with {@link createReviewStream}, so prose,
*   Markdown fences, `allow` with a `reason`, `low + deny`, and a truncated
*   finish no longer become `AUTO_REVIEW_FAILED`, and an unreadable reply
*   degrades to an approval prompt instead of a hard failure. A reviewer that
*   never answered — a quota, a dropped connection — settles the same way.
*
* It also wraps the approval seam so a human "no" can carry a reason. The
* approval vocabulary is closed, so the reason cannot ride the answer; instead
* the plugin asks one follow-up question after a rejection and injects the
* answer into the agent's next step, where the model reads it next to the tool
* error instead of guessing. The question quotes the reason the approval
* request itself carried — the card that showed it is down by then — so the
* human can reread an automatic denial while explaining their own. See
* `./reason.ts`.
*
* DSH 0.4.1 replaced the Auto review gate with its own response-level review,
* verdict tool, judging rules, and auxiliary-model selection. From that release
* on the plugin leaves every `auto-review` request alone (route, system prompt,
* tool schema, and stream); only the rejection-reason wrapper remains active.
* The version check falls back to the request's `verdict` tool when a host
* does not publish its runtime version, so Auto review's shared compaction
* requests (which also use `purpose: 'auto-review'` and forbid tool calls) are
* never mistaken for the legacy JSON protocol.
*
* Every knob is optional; with no configuration the plugin only repairs output
* and keeps the main model as the reviewer.
*
* @module dsh-auto-review-model-select
*/
/** Cordis plugin name used by Loader diagnostics. */
const name = "auto-review-model-select";
/** Only the LLM service is required; the approval seam is used opportunistically. */
const inject = ["llm"];
/**
* Model routes already dispatched by this plugin. A review request we created
* ourselves must pass through on its second trip through the waterfall.
*/
const selfDispatched = /* @__PURE__ */ new WeakSet();
/** Read one config value from a volatile handle or a plain literal. */
function read(value, fallback) {
	if (value === void 0) return fallback;
	if (typeof value === "object" && typeof value.get === "function") return value.get() ?? fallback;
	return value;
}
/** Interpret one boolean config value. */
function flag(value, fallback) {
	const raw = read(value, fallback);
	return typeof raw === "boolean" ? raw : fallback;
}
/** Interpret one non-negative integer config value. */
function count(value, fallback, max) {
	const raw = read(value, fallback);
	if (!Number.isFinite(raw)) return fallback;
	return Math.min(max, Math.max(0, Math.trunc(raw)));
}
/** Interpret one trimmed string config value. */
function text(value) {
	return read(value, "").trim();
}
/** Whether the request is Auto review's `verdict` tool protocol (DSH 0.4.1+). */
function usesVerdictTool(options) {
	if (!Array.isArray(options.tools)) return false;
	return options.tools.some((tool) => tool !== null && typeof tool === "object" && tool.name === "verdict");
}
/** Read the running DSH version from the profile context or desktop environment. */
function hostDshVersion(ctx) {
	const profile = typeof ctx.get === "function" ? ctx.get("profileContext") : void 0;
	if (typeof profile?.runtimeVersion === "string") return profile.runtimeVersion;
	return typeof process !== "undefined" ? process.env.DSH_CLIENT_VERSION : void 0;
}
/**
* Install the reviewer route override and the output repair.
* @param ctx - calling plugin context.
* @param config - the row's configuration.
*/
function apply(ctx, config = {}) {
	installReview(ctx, config);
	installReason(ctx, config);
}
/**
* Rewrite the reviewer route and normalize its decision stream.
* @param ctx - calling plugin context.
* @param config - the row's configuration.
*/
function installReview(ctx, config) {
	const nativeAutoReview = isNativeAutoReviewRelease(hostDshVersion(ctx));
	const route = () => {
		const provider = text(config.provider);
		const model = text(config.model);
		return provider === "" || model === "" ? void 0 : {
			provider,
			model
		};
	};
	ctx.effect(() => ctx.on("llm/stream", (options, next) => {
		if (options === null || typeof options !== "object" || options.purpose !== "auto-review") return next();
		if (selfDispatched.has(options)) return next();
		if (!flag(config.enabled, true)) return next();
		if (nativeAutoReview || usesVerdictTool(options)) return next();
		const target = route();
		const effort = text(config.reasoningEffort);
		const hint = flag(config.hint, true) && typeof options.system === "string" && options.system !== "";
		let base = options;
		if (target !== void 0 || effort !== "" || hint) {
			const rewritten = { ...options };
			if (target !== void 0) {
				rewritten.provider = target.provider;
				rewritten.model = target.model;
			}
			if (effort !== "") rewritten.reasoningEffort = effort;
			if (hint) rewritten.system = `${options.system ?? ""}\n\n${HINT}`;
			selfDispatched.add(rewritten);
			base = rewritten;
		}
		const stream = base === options ? next() : ctx.llm.stream(base);
		if (!flag(config.repair, true)) return stream;
		return createReviewStream(stream, {
			retry: count(config.retry, 1, 2),
			fallback: text(config.fallback) === "fail" ? "fail" : "deny",
			attempt: async () => {
				const flagged = {
					...base,
					messages: [...base.messages, {
						role: "user",
						content: [{
							type: "text",
							text: REPAIR_INSTRUCTION
						}]
					}]
				};
				selfDispatched.add(flagged);
				return ctx.llm.stream(flagged);
			}
		});
	}), "auto-review-model-select: review route and repair");
}
/**
* Ask one question after a rejection and inject the answer.
*
* The listener is registered with `prepend`, so it wraps every other answerer —
* including the browser card that produces the human outcome — and sees the
* rejection before `dsh-tools` turns it into a bare tool error. Asking happens
* before that error is produced, which is what puts the reason in the same next
* step the model reads the error in.
*
* A rejection with no answer, a skipped question, a withdrawn approval, a
* subagent caller, or an absent question channel all settle exactly as the
* plain rejection would: the feature adds an explanation when one exists and
* never withholds or reshapes the decision itself. The question has no
* deadline — a half-typed reason is worth nothing — so a cancelled turn, not
* the clock, is what closes an unanswered card. When the approval request
* carried a reason, the question quotes it; the quote is presentation only and
* never changes the answer or the injected notice.
*
* @param ctx - calling plugin context.
* @param config - the row's configuration.
*/
function installReason(ctx, config) {
	/** One question at a time: the composer seat holds one pending request. */
	let asking = false;
	ctx.inject(["userQuestions"], (scope) => {
		/** Wrap one decision: a rejection may gain a reason, nothing else changes. */
		const explain = async (request, next) => {
			const outcome = await next();
			if (outcome !== "rejected") return outcome;
			if (asking) return outcome;
			try {
				if (!flag(config.enabled, true) || !flag(config.askReason, true)) return outcome;
				if (request === null || typeof request !== "object") return outcome;
				const agent = request.agent;
				if (typeof request.callId !== "string" || agent === void 0) return outcome;
				if (agent.session?.header?.origin === "subagent") return outcome;
				if (typeof agent.inject !== "function") return outcome;
				const toolName = typeof request.toolName === "string" && request.toolName !== "" ? request.toolName : "tool";
				const askerReason = askerReasonOf(request);
				asking = true;
				const reason = reasonOf(await scope.userQuestions.ask({
					agent,
					questions: [rejectionQuestion(toolName, askerReason)],
					...request.signal === void 0 ? {} : { signal: request.signal }
				}));
				if (reason !== void 0 && request.signal?.aborted !== true) agent.inject?.(createRejectionMessage(toolName, reason, newMessageId()));
			} catch {} finally {
				asking = false;
			}
			return outcome;
		};
		scope.effect(() => scope.on("approval/request", (request, next) => explain(request, next), { prepend: true }), "auto-review-model-select: rejection reason");
	});
}
/** Mint one message identity for an injected context message. */
function newMessageId() {
	return crypto.randomUUID();
}
/**
* Configuration schema. Volatile fields update in place, so a settings change
* applies to the next reviewed call without restarting the plugin.
*/
const Config = Schema.object({
	enabled: Schema.boolean().default(true).volatile(),
	provider: Schema.string().default("").volatile(),
	model: Schema.string().default("").volatile(),
	reasoningEffort: Schema.string().default("").volatile(),
	hint: Schema.boolean().default(true).volatile(),
	repair: Schema.boolean().default(true).volatile(),
	retry: Schema.number().default(1).volatile(),
	fallback: Schema.string().default("deny").volatile(),
	askReason: Schema.boolean().default(true).volatile()
});
export { Config, apply, inject, name };

//# sourceMappingURL=index.js.map