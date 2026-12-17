const zlib = require('zlib');

/*
 * Interpretação dos arquivos oficiais (funções puras):
 *   - CBS: JSON da API "Consultar créditos" da Receita (docs.receitafederal.gov.br/apuracao-cbs), um registro por
 *     documento, período e origem, com a posição atual dos valores;
 *   - IBS: extrato da conta corrente fiscal do Comitê Gestor (MOC v1.10), .json ou .zip. Cada linha é definitiva e os
 *     saldos são a soma das linhas. Só entram as operações em que a empresa é a adquirente.
 */

class ErroArquivo extends Error { constructor(m) { super(m); this.status = 422; } }

const LIMITE_DESCOMPRIMIDO = 100 * 1024 * 1024;
const LIMITE_ARQUIVOS_ZIP = 500;
const numero = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const FORMATO = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' });

/** Data com fuso ("2026-02-10 09:15:00.000 +00:00", ISO 8601) → "AAAA-MM-DD HH:MM:SS" em Brasília; null se inválida. */
function dataLocal(v) {
	const m = String(v || '').trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/);
	if (!m) return null;
	if (!m[3]) return `${m[1]} ${m[2] || '00:00:00'}`;
	const d = new Date(`${m[1]}T${m[2]}${m[3] === 'Z' ? 'Z' : m[3].replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2')}`);
	return Number.isNaN(d.getTime()) ? null : FORMATO.format(d);
}

/** Dados que a chave de 44 posições traz: emitente, modelo, série e número. */
function daChave(chave) {
	if (!/^\d{44}$/.test(chave)) return { emitenteDoc: '', modelo: null, serie: '', numero: '' };
	const semZeros = (t) => t.replace(/^0+(?=\d)/, '');
	return { emitenteDoc: chave.slice(6, 20), modelo: chave.slice(20, 22), serie: semZeros(chave.slice(22, 25)), numero: semZeros(chave.slice(25, 34)) };
}

function comoObjeto(conteudo) {
	if (conteudo && typeof conteudo === 'object' && !Buffer.isBuffer(conteudo)) return conteudo;
	try { return JSON.parse(String(conteudo).replace(/^﻿/, '')); } catch (e) { throw new ErroArquivo('O arquivo não é um JSON válido.'); }
}

/** Retorno da API de créditos da CBS → { geradoEm, registros }. base: raiz do CNPJ esperada. */
function lerCbs(conteudo, base) {
	const j = comoObjeto(conteudo);
	if (!Array.isArray(j.apuracao)) throw new ErroArquivo('O arquivo não tem a lista de apurações da CBS.');
	if (soDigitos(j.ni).slice(0, 8) !== base) throw new ErroArquivo('O arquivo é de outro CNPJ.');
	const registros = [];
	for (const a of j.apuracao) {
		const pa = String(a.pa || '').match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
		if (!pa) throw new ErroArquivo(`Período de apuração inválido no arquivo: ${String(a.pa).slice(0, 20)}.`);
		for (const c of a.creditos || []) {
			const cbs = c.cbs || {};
			const ap = cbs.apropriacao || {};
			const ut = ap.utilizacao || {};
			const nu = ut.naoUtilizado || {};
			const chave = String(c.chave || '').trim().slice(0, 100);
			if (!chave) continue;
			const dados = daChave(chave);
			registros.push({
				chave, ...dados, modelo: String(c.documento || dados.modelo || '').slice(0, 2) || null, emissao: dataLocal(c.emissao), periodo: `${pa[2]}-${pa[1]}-01`,
				origem: Number(c.origem) || 0, lancamento: 0, historico: null, registro: dataLocal(c.registro), atualizacao: dataLocal(c.atualizacao),
				excedente: numero(cbs.excedente), apurado: numero(cbs.apurado), inapropriavel: numero(ap.inapropriavel), suspenso: numero(ap.suspenso),
				prescrito: numero(ap.prescrito), aApropriar: numero(ap.aApropriar), apropriado: numero(ap.apropriado), inutilizavel: numero(ut.inutilizavel),
				utilizado: numero(ut.utilizado), restabelecido: numero(ut.restabelecido), saldo: numero(nu.saldoCredor), pedidoRessarcimento: numero(nu.pedidoRessarcimento),
			});
		}
	}
	return { geradoEm: dataLocal(j.geradoEm), registros };
}

/** Extrato do IBS → { geradoEm, de, ate, registros, ignoradas }. ignoradas: operações em que a empresa não é a adquirente. */
function lerIbs(conteudo, base) {
	const j = comoObjeto(conteudo);
	const header = j.header || {};
	const operacoes = Array.isArray(j.operacoes) ? j.operacoes : header.operacoes;
	if (!Array.isArray(operacoes)) throw new ErroArquivo('O arquivo não é o extrato do IBS (falta a lista de operações).');
	const registros = [];
	let ignoradas = 0;
	for (const o of operacoes) {
		const chave = String(o.CHAVE_ACESSO || '').trim().slice(0, 100);
		if (!chave || soDigitos(o.CNPJ_ADQUIRENTE).slice(0, 8) !== base) { ignoradas += 1; continue; }
		for (const l of (o.extrato_cc && o.extrato_cc.lista) || []) {
			const quando = dataLocal(l.DTH_LANCTO);
			const id = String(l.ID ?? '');
			if (!/^\d{1,19}$/.test(id) || !quando) throw new ErroArquivo(`Lançamento sem identificação ou sem data na operação ${chave}.`);
			const aApropriar = numero(l.CREDITO_A_PROPRIAR ?? l.CREDITO_A_APROPRIAR);
			const saldo = numero(l.CREDITO_NAO_UTILIZADO);
			const utilizado = numero(l.CREDITO_UTILIZADO);
			if (!aApropriar && !saldo && !utilizado) continue;
			registros.push({
				chave, ...daChave(chave), emissao: dataLocal(o.DTH_EMISSAO), periodo: `${quando.slice(0, 7)}-01`, origem: 0, lancamento: id,
				historico: String(l.MOV ?? '').slice(0, 150) || null, registro: quando, atualizacao: quando, excedente: 0, inapropriavel: 0, suspenso: 0, prescrito: 0,
				inutilizavel: 0, restabelecido: 0, pedidoRessarcimento: 0, aApropriar, saldo, utilizado,
				apropriado: numero(saldo + utilizado), apurado: numero(aApropriar + saldo + utilizado),
			});
		}
	}
	const p = header.parametrosgeracao || {};
	return { geradoEm: dataLocal(header.datageracao), de: dataLocal(p.datainicial), ate: dataLocal(p.datafinal), registros, ignoradas };
}

/** Arquivos .json de um .zip (só o que o portal usa: sem senha, "stored" ou "deflate"). */
function abrirZip(buf) {
	const fim = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	if (fim < 0 || fim + 22 > buf.length) throw new ErroArquivo('O arquivo .zip está incompleto ou danificado.');
	const total = buf.readUInt16LE(fim + 10);
	if (total > LIMITE_ARQUIVOS_ZIP) throw new ErroArquivo(`O .zip tem arquivos demais (até ${LIMITE_ARQUIVOS_ZIP}).`);
	let pos = buf.readUInt32LE(fim + 16);
	let restante = LIMITE_DESCOMPRIMIDO;
	const arquivos = [];
	try {
		for (let i = 0; i < total; i += 1) {
			if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('índice');
			const metodo = buf.readUInt16LE(pos + 10);
			const tamanho = buf.readUInt32LE(pos + 20);
			const nomeTam = buf.readUInt16LE(pos + 28);
			const nome = buf.toString('utf8', pos + 46, pos + 46 + nomeTam);
			const local = buf.readUInt32LE(pos + 42);
			if (/\.json$/i.test(nome) && !/^__MACOSX\//.test(nome)) {
				if (buf.readUInt16LE(pos + 8) & 1) throw new ErroArquivo('O .zip tem senha. Baixe de novo o arquivo do portal.');
				const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
				const dados = buf.subarray(inicio, inicio + tamanho);
				const aberto = metodo === 8 ? zlib.inflateRawSync(dados, { maxOutputLength: restante }) : dados;
				if (metodo !== 0 && metodo !== 8) throw new Error('método');
				restante -= aberto.length;
				if (restante <= 0) throw new ErroArquivo('O conteúdo do .zip é grande demais.');
				arquivos.push({ nome, conteudo: aberto.toString('utf8') });
			}
			pos += 46 + nomeTam + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
		}
	} catch (e) {
		if (e instanceof ErroArquivo) throw e;
		throw new ErroArquivo('O arquivo .zip está danificado ou tem conteúdo grande demais.');
	}
	if (!arquivos.length) throw new ErroArquivo('O .zip não tem nenhum arquivo .json.');
	return arquivos;
}

/** Arquivo enviado (.json ou .zip) → lista de { nome, conteudo }. */
function abrir(buf, nome) {
	if (buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50) return abrirZip(buf);
	return [{ nome, conteudo: buf.toString('utf8') }];
}

module.exports = { lerCbs, lerIbs, abrir, dataLocal, daChave, ErroArquivo };
