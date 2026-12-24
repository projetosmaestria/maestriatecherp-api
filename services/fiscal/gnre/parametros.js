const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const r = require('./regras');
const { ErroGnre, opcoes, conferirAuxiliares } = require('./guia');

/*
 * Parâmetros da GNRE por empresa: parametro_gnre (ambiente e último lote) e parametro_gnre_padrao_estado (receita,
 * documento, produto e detalhamento de cada UF de destino), os mesmos do SAX desktop (Empresa > Parâmetros > GNRE).
 * Pastas, schemas, certificado do Windows, forma de emissão e versão ficam só no desktop e não são mexidos.
 */

const PRI = () => bancoEmpresa.banco('principal');
const { num, texto } = r;
const LOTE_MAXIMO = 999999999;

async function ler(filial, t = null) {
	const [p] = await b.consultar(`SELECT ID id, AMBIENTE ambiente, ULTIMO_LOTE_TRANSMITIDO ultimo_lote FROM ${PRI()}.parametro_gnre WHERE EMPRESA_ID = :f ORDER BY ID LIMIT 1`, { f: num(filial) }, t);
	const padroes = p ? await b.consultar(`SELECT ID id, UF_DESTINO uf, TIPO_IMPOSTO tipo_imposto, TRANSMITIR_INSCRICAO_ESTADUAL transmitir_ie, NULLIF(RECEITA_GNRE_ID, 0) receita,
			NULLIF(DOCUMENTO_GNRE_ID, 0) documento, NULLIF(PRODUTO_GNRE_ID, 0) produto, NULLIF(DETALHAMENTO_GNRE_ID, 0) detalhamento
		FROM ${PRI()}.parametro_gnre_padrao_estado WHERE PARAMETRO_GNRE_ID = :id ORDER BY UF_DESTINO, ID`, { id: p.id }, t) : [];
	return {
		id: p ? num(p.id) : null, ambiente: p ? p.ambiente : 'HOMOLOGACAO', ultimo_lote: p ? num(p.ultimo_lote) : 0,
		// 'ICMS +FCP' é o valor do banco sem o script_gnre.sql
		padroes: padroes.map((x) => ({ ...x, tipo_imposto: x.tipo_imposto === 'ICMS +FCP' ? 'ICMS_FCP' : x.tipo_imposto })),
	};
}

async function abrir(filial) {
	return { parametros: await ler(filial), opcoes: { ...(await opcoes()), ufs: r.UFS, impostos: r.IMPOSTOS } };
}

/** Grava os parâmetros e a lista completa de padrões (a UF que não veio sai). Devolve { antes, depois }. */
async function gravar(filial, corpo) {
	const erros = [];
	const ambiente = texto(corpo.ambiente).toUpperCase();
	if (!['PRODUCAO', 'HOMOLOGACAO'].includes(ambiente)) erros.push('Escolha o ambiente (produção ou homologação).');
	const lote = Number(corpo.ultimo_lote === '' || corpo.ultimo_lote === undefined ? 0 : corpo.ultimo_lote);
	if (!Number.isInteger(lote) || lote < 0 || lote > LOTE_MAXIMO) erros.push('O último lote precisa ser um número inteiro, de 0 a 999999999.');
	if (!Array.isArray(corpo.padroes)) erros.push('Envie a lista de padrões por UF.');
	const { linhas, erros: errosPadroes } = r.normalizarPadroes(corpo.padroes);
	erros.push(...errosPadroes);
	if (!erros.length) for (const l of linhas) erros.push(...(await conferirAuxiliares(l, l.uf, null, `Padrões por UF, ${l.uf}: `)).erros);
	if (!erros.length && linhas.some((l) => l.tipo_imposto === 'ICMS_FCP') && !(await aceitaIcmsFcp())) {
		erros.push('O banco desta empresa ainda não aceita o imposto "ICMS-ST + FCP" nos padrões por UF. Peça ao suporte para aplicar o script do banco (script_gnre.sql).');
	}
	if (erros.length) throw new ErroGnre(422, `Corrija os campos:<br>- ${erros.join('<br>- ')}`, erros);

	return b.emTransacao(null, async (t) => {
		const [emp] = await b.consultar(`SELECT FILIAL f, UPPER(TRIM(ESTADO)) uf FROM ${PRI()}.empresas WHERE FILIAL = :f FOR UPDATE`, { f: num(filial) }, t);
		if (!emp) throw new ErroGnre(404, 'Empresa não encontrada.');
		const antes = await ler(filial, t);
		let id = antes.id;
		if (id) await b.executar(`UPDATE ${PRI()}.parametro_gnre SET AMBIENTE = :ambiente, ULTIMO_LOTE_TRANSMITIDO = :lote WHERE ID = :id`, { id, ambiente, lote }, t);
		else {
			id = await b.inserir(`INSERT INTO ${PRI()}.parametro_gnre (EMPRESA_ID, AMBIENTE, ULTIMO_LOTE_TRANSMITIDO, UF_EMITENTE, VERSAO_DOCUMENTO_FISCAL) VALUES (:f, :ambiente, :lote, :uf, 've200')`,
				{ f: num(filial), ambiente, lote, uf: r.UFS.includes(emp.uf) ? emp.uf : 'PR' }, t);
		}
		// Só mexe no que mudou: o desktop guarda o ID de cada linha
		const atuais = new Map();
		for (const p of antes.padroes) {
			if (atuais.has(p.uf) || !linhas.some((l) => l.uf === p.uf)) await b.executar(`DELETE FROM ${PRI()}.parametro_gnre_padrao_estado WHERE ID = :id`, { id: p.id }, t);
			else atuais.set(p.uf, p.id);
		}
		for (const l of linhas) {
			const v = { par: id, uf: l.uf, imposto: l.tipo_imposto, ie: l.transmitir_ie, receita: l.receita, documento: l.documento, produto: l.produto, detalhamento: l.detalhamento, id: atuais.get(l.uf) || 0 };
			if (v.id) {
				await b.executar(`UPDATE ${PRI()}.parametro_gnre_padrao_estado SET TIPO_IMPOSTO = :imposto, TRANSMITIR_INSCRICAO_ESTADUAL = :ie, RECEITA_GNRE_ID = :receita,
					DOCUMENTO_GNRE_ID = :documento, PRODUTO_GNRE_ID = :produto, DETALHAMENTO_GNRE_ID = :detalhamento WHERE ID = :id`, v, t);
			} else {
				await b.inserir(`INSERT INTO ${PRI()}.parametro_gnre_padrao_estado (PARAMETRO_GNRE_ID, UF_DESTINO, TIPO_IMPOSTO, TRANSMITIR_INSCRICAO_ESTADUAL, RECEITA_GNRE_ID,
					DOCUMENTO_GNRE_ID, PRODUTO_GNRE_ID, DETALHAMENTO_GNRE_ID) VALUES (:par, :uf, :imposto, :ie, :receita, :documento, :produto, :detalhamento)`, v, t);
			}
		}
		return { antes, depois: await ler(filial, t) };
	});
}

async function aceitaIcmsFcp() {
	const [c] = await b.consultar(`SELECT COLUMN_TYPE t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'parametro_gnre_padrao_estado' AND COLUMN_NAME = 'TIPO_IMPOSTO'`, { banco: `${bancoEmpresa.prefixo()}_principal` });
	return !!c && String(c.t).includes("'ICMS_FCP'");
}

module.exports = { abrir, gravar, ler };
