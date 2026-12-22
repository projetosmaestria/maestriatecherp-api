const b = require('../dfe/banco');
const { PRI } = require('./estrutura');
const sincronizacao = require('./sincronizacao');
const { soDigitos } = require('./leitura');

/*
 * Grava os débitos informados pela Receita, ligados aos documentos do SAX pela chave. A posição mais recente substitui a
 * anterior (nunca por uma mais antiga) e cada mudança dos valores entra em debito_cbs_historico. Documento que o SAX não
 * tem entra como "só da Receita" (ORIGEM_LINHA = RECEITA), ligado à nota lançada quando a chave existir no SAX.
 */

const CAMPOS = {
	REGISTRO: 'registro', ATUALIZACAO: 'atualizacao', EXCEDENTE: 'excedente', APURADO: 'apurado', INEXIGIVEL: 'inexigivel', SUSPENSO: 'suspenso',
	PGTO_ANTECIPADO: 'pgtoAntecipado', EXTINTO: 'extinto', SALDO_DEVEDOR: 'saldoDevedor',
};
const VALORES = ['EXCEDENTE', 'APURADO', 'INEXIGIVEL', 'SUSPENSO', 'PGTO_ANTECIPADO', 'EXTINTO', 'SALDO_DEVEDOR'];
const LOTE = 200;

const dia = (t) => (t ? t.slice(0, 10) : null);
const somarDias = (data, n) => { const d = new Date(`${data}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const chaveLinha = (doc, periodo, origem) => `${doc}|${periodo}|${Number(origem)}`;
const mudou = (atual, r) => !atual || VALORES.some((c) => Math.abs(Number(atual[c]) - Number(r[CAMPOS[c]])) > 0.004);
// Só a posição mais nova substitui a gravada
const maisNovo = (atual, r) => !atual || !atual.ATUAL || !r.atualizacao || r.atualizacao >= atual.ATUAL;

/** Filiais e notas do SAX para os documentos que só a Receita informou. */
async function ligarAoSax(base, novos, t) {
	const empresas = await b.consultar(`SELECT FILIAL, CNPJ FROM ${PRI}.empresas`, {}, t);
	const filialDe = new Map(empresas.map((l) => [soDigitos(l.CNPJ), Number(l.FILIAL)]));
	const chaves44 = novos.map((r) => r.chave).filter((c) => c.length === 44);
	const notas = new Map();
	for (let i = 0; i < chaves44.length; i += 500) {
		(await b.consultar(`SELECT CODIGO, FILIAL, TRIM(CHAVE_NFE) CHAVE FROM ${PRI}.cad_nf WHERE CHAVE_NFE IN (:chaves) ORDER BY CODIGO DESC`, { chaves: chaves44.slice(i, i + 500) }, t))
			.forEach((l) => { if (!notas.has(l.CHAVE)) notas.set(l.CHAVE, l); });
	}
	return novos.map((r) => {
		const nota = notas.get(r.chave);
		return { ...r, filial: nota ? Number(nota.FILIAL) : filialDe.get(r.emitenteDoc) || null, nota: nota ? Number(nota.CODIGO) : null, base };
	});
}

/** registros → { documentos, novosNaLista, ids }. */
async function gravar(base, registros, consultaId) {
	const chaves = [...new Set(registros.map((r) => r.chave))];
	await sincronizacao.lerPorChaves(base, chaves);
	let novosNaLista = 0;
	const ids = new Map();
	await b.emTransacao(null, async (t) => {
		const buscarIds = async (lista) => (await b.consultar(`SELECT ID, CHAVE FROM ${PRI}.debito_cbs_documento WHERE CNPJ_BASE = :base AND CHAVE IN (:lista)`, { base, lista }, t))
			.forEach((l) => ids.set(l.CHAVE, Number(l.ID)));
		for (let i = 0; i < chaves.length; i += LOTE) {
			const lista = chaves.slice(i, i + LOTE);
			await buscarIds(lista);
			const faltam = lista.filter((c) => !ids.has(c)).map((c) => registros.find((r) => r.chave === c));
			if (!faltam.length) continue;
			const ligados = await ligarAoSax(base, faltam, t);
			const valores = { base };
			const sql = ligados.map((r, k) => {
				Object.assign(valores, { [`c${k}`]: r.chave, [`m${k}`]: r.modelo, [`n${k}`]: r.numero, [`s${k}`]: r.serie, [`e${k}`]: dia(r.emissao), [`f${k}`]: r.filial, [`o${k}`]: r.nota });
				return `(:base, 'RECEITA', :f${k}, :o${k}, :c${k}, :m${k}, :n${k}, :s${k}, :e${k}, NOW())`;
			});
			novosNaLista += await b.executar(`INSERT IGNORE INTO ${PRI}.debito_cbs_documento (CNPJ_BASE, ORIGEM_LINHA, FILIAL, NOTA, CHAVE, MODELO, NUMERO, SERIE, EMISSAO, LIDO_EM)
				VALUES ${sql.join(', ')}`, valores, t);
			await buscarIds(faltam.map((r) => r.chave));
		}
		// Posição atual de cada documento, período e origem, para o histórico e para não voltar a uma posição mais antiga
		const atuais = new Map();
		const docIds = [...new Set(chaves.map((c) => ids.get(c)).filter(Boolean))];
		for (let i = 0; i < docIds.length; i += 500) {
			(await b.consultar(`SELECT DOCUMENTO_ID, ORIGEM, ${VALORES.join(', ')}, DATE_FORMAT(PERIODO, '%Y-%m-%d') P, DATE_FORMAT(ATUALIZACAO, '%Y-%m-%d %H:%i:%s') ATUAL FROM ${PRI}.debito_cbs_oficial WHERE DOCUMENTO_ID IN (:lista) FOR UPDATE`,
				{ lista: docIds.slice(i, i + 500) }, t)).forEach((l) => atuais.set(chaveLinha(l.DOCUMENTO_ID, l.P, l.ORIGEM), l));
		}
		const aplicar = registros.filter((r) => ids.has(r.chave) && maisNovo(atuais.get(chaveLinha(ids.get(r.chave), r.periodo, r.origem)), r));
		const colunas = Object.keys(CAMPOS);
		for (let i = 0; i < aplicar.length; i += LOTE) {
			const parte = aplicar.slice(i, i + LOTE);
			const valores = { consulta: consultaId };
			const sql = parte.map((r, k) => {
				Object.assign(valores, { [`d${k}`]: ids.get(r.chave), [`p${k}`]: r.periodo, [`o${k}`]: r.origem });
				return `(:d${k}, :p${k}, :o${k}, :consulta, ${colunas.map((c) => { valores[`${c}_${k}`] = r[CAMPOS[c]]; return `:${c}_${k}`; }).join(', ')})`;
			});
			await b.executar(`INSERT INTO ${PRI}.debito_cbs_oficial (DOCUMENTO_ID, PERIODO, ORIGEM, CONSULTA_ID, ${colunas.join(', ')}) VALUES ${sql.join(', ')}
				ON DUPLICATE KEY UPDATE CONSULTA_ID = VALUES(CONSULTA_ID), ${colunas.map((c) => `${c} = VALUES(${c})`).join(', ')}`, valores, t);
			const historico = parte.filter((r) => mudou(atuais.get(chaveLinha(ids.get(r.chave), r.periodo, r.origem)), r));
			if (historico.length) {
				const hv = { consulta: consultaId };
				const hs = historico.map((r, k) => {
					Object.assign(hv, { [`d${k}`]: ids.get(r.chave), [`p${k}`]: r.periodo, [`o${k}`]: r.origem, [`a${k}`]: r.atualizacao });
					return `(:d${k}, :p${k}, :o${k}, :consulta, :a${k}, NOW(), ${VALORES.map((c) => { hv[`${c}_${k}`] = r[CAMPOS[c]]; return `:${c}_${k}`; }).join(', ')})`;
				});
				await b.executar(`INSERT INTO ${PRI}.debito_cbs_historico (DOCUMENTO_ID, PERIODO, ORIGEM, CONSULTA_ID, ATUALIZACAO, GRAVADO_EM, ${VALORES.join(', ')}) VALUES ${hs.join(', ')}`, hv, t);
			}
		}
	});
	return { documentos: chaves.length, novosNaLista, ids: [...new Set(chaves.map((c) => ids.get(c)).filter(Boolean))] };
}

module.exports = { gravar, somarDias, dia, mudou, maisNovo };
