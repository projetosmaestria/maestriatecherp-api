/*
 * Dias úteis bancários e utilidades de dígitos para a remessa de pagamentos (módulo puro, sem banco).
 * Datas sempre no formato 'AAAA-MM-DD'; as contas de calendário são feitas em UTC para não sofrer com horário de verão.
 */

const DIA_MS = 24 * 60 * 60 * 1000;

function apenasDigitos(texto) {
	return String(texto === undefined || texto === null ? '' : texto).replace(/\D/g, '');
}

function doisDigitos(n) {
	return String(n).padStart(2, '0');
}

function isoDeUtc(ms) {
	const d = new Date(ms);
	return `${d.getUTCFullYear()}-${doisDigitos(d.getUTCMonth() + 1)}-${doisDigitos(d.getUTCDate())}`;
}

// Aceita 'AAAA-MM-DD' ou Date (usa a data local do Date); devolve milissegundos UTC da meia-noite
function paraUtc(data) {
	if (data instanceof Date) {
		if (isNaN(data.getTime())) throw new Error('Data inválida.');
		return Date.UTC(data.getFullYear(), data.getMonth(), data.getDate());
	}
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(data || '').trim());
	if (!m) throw new Error(`Data inválida: "${data}" (use AAAA-MM-DD).`);
	const ano = Number(m[1]);
	const mes = Number(m[2]);
	const dia = Number(m[3]);
	const ms = Date.UTC(ano, mes - 1, dia);
	const d = new Date(ms);
	if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) {
		throw new Error(`Data inválida: "${data}".`);
	}
	return ms;
}

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano)
function pascoa(ano) {
	const a = ano % 19;
	const b = Math.floor(ano / 100);
	const c = ano % 100;
	const d = Math.floor(b / 4);
	const e = b % 4;
	const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - d - g + 15) % 30;
	const i = Math.floor(c / 4);
	const k = c % 4;
	const l = (32 + 2 * e + 2 * i - h - k) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const mes = Math.floor((h + l - 7 * m + 114) / 31);
	const dia = ((h + l - 7 * m + 114) % 31) + 1;
	return Date.UTC(ano, mes - 1, dia);
}

/*
 * Feriados nacionais em que os bancos não abrem: datas fixas, Carnaval (segunda e terça), Sexta-feira Santa e
 * Corpus Christi (pela Páscoa) e 20/11 (Consciência Negra, nacional desde 2024). Devolve [{ data, nome }] em ordem.
 */
function feriadosNacionais(ano) {
	ano = Number(ano);
	if (!Number.isInteger(ano) || ano < 1900 || ano > 2999) throw new Error(`Ano inválido: ${ano}.`);
	const fixo = (mes, dia, nome) => ({ data: `${ano}-${doisDigitos(mes)}-${doisDigitos(dia)}`, nome });
	const p = pascoa(ano);
	const movel = (deslocamento, nome) => ({ data: isoDeUtc(p + deslocamento * DIA_MS), nome });
	const lista = [
		fixo(1, 1, 'Confraternização Universal'),
		movel(-48, 'Carnaval (segunda-feira)'),
		movel(-47, 'Carnaval (terça-feira)'),
		movel(-2, 'Sexta-feira Santa'),
		fixo(4, 21, 'Tiradentes'),
		fixo(5, 1, 'Dia do Trabalho'),
		movel(60, 'Corpus Christi'),
		fixo(9, 7, 'Independência do Brasil'),
		fixo(10, 12, 'Nossa Senhora Aparecida'),
		fixo(11, 2, 'Finados'),
		fixo(11, 15, 'Proclamação da República'),
		fixo(12, 25, 'Natal'),
	];
	if (ano >= 2024) lista.push(fixo(11, 20, 'Dia Nacional de Zumbi e da Consciência Negra'));
	return lista.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
}

const cacheFeriados = new Map();
function conjuntoFeriados(ano) {
	if (!cacheFeriados.has(ano)) cacheFeriados.set(ano, new Set(feriadosNacionais(ano).map((f) => f.data)));
	return cacheFeriados.get(ano);
}

// Dia útil bancário: não é sábado, domingo, feriado nacional nem uma das datas extras ('AAAA-MM-DD')
function ehDiaUtil(data, extras = []) {
	const ms = paraUtc(data);
	const d = new Date(ms);
	const semana = d.getUTCDay();
	if (semana === 0 || semana === 6) return false;
	const iso = isoDeUtc(ms);
	if (conjuntoFeriados(d.getUTCFullYear()).has(iso)) return false;
	return !(extras || []).includes(iso);
}

// A própria data, se for dia útil; senão o primeiro dia útil seguinte. Devolve 'AAAA-MM-DD'.
function proximoDiaUtil(data, extras = []) {
	let ms = paraUtc(data);
	for (let i = 0; i < 60; i++) {
		if (ehDiaUtil(isoDeUtc(ms), extras)) return isoDeUtc(ms);
		ms += DIA_MS;
	}
	throw new Error('Não foi encontrado dia útil nos 60 dias seguintes; confira as datas extras.');
}

/*
 * Separa número e dígito verificador de agência/conta: "0406-5", "20.623-7", "4541", "013009070-8".
 * O DV é o que vem depois do último "-" (dígito ou X); DV de 2 posições → vale a primeira (Nota G006 do Sicredi).
 */
function separarDv(texto) {
	const bruto = String(texto === undefined || texto === null ? '' : texto).trim();
	const pos = bruto.lastIndexOf('-');
	if (pos < 0) return { numero: apenasDigitos(bruto), dv: '' };
	const dv = bruto.slice(pos + 1).replace(/[^0-9Xx]/g, '').toUpperCase();
	return { numero: apenasDigitos(bruto.slice(0, pos)), dv: dv.slice(0, 1) };
}

module.exports = { feriadosNacionais, ehDiaUtil, proximoDiaUtil, separarDv, apenasDigitos, pascoa: (ano) => isoDeUtc(pascoa(ano)) };
