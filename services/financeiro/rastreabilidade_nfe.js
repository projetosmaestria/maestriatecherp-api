const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Rastro da NF-e (grupo "rastro" do item: nLote, qLote, dFab, dVal) a partir dos lotes do item da nota de saída.
 *
 * O XML da NF-e é montado pelo SAX desktop (VENDAS/NFe.pas, também usado pelo serviço de transmissão que o SAX Web
 * chama em POST /faturamentos/transmitir): ele lê o rastro de mvto_produtos_rastreabilidade com
 * "left join ... on NOTA_FISCAL_ID = CHAVE_MVTO AND ITEM = ITEM" (NFe.pas 6993-7007 e 9144-9151) e põe um rastro por
 * item. No desktop o rastro é digitado à parte (uFrmRastreabilidadeItem, uma linha por item) quando
 * parametros.INFORMAR_RASTREABILIDADE_VENDAS = 'S' (NF.pas 20291, gravação em 31696).
 *
 * Para continuar compatível, o SAX Web grava no máximo UMA linha por item (duas linhas fariam o join repetir o item no
 * XML) e só quando ela é válida para a NF-e (o leiaute exige nLote, qLote, dFab e dVal):
 *   - parâmetro INFORMAR_RASTREABILIDADE_VENDAS = 'S' e item de SAÍDA com lotes (produto com "Controla lote/série");
 *   - um único lote (séries do mesmo lote, com as mesmas datas, contam como um), com o número do lote (série sozinha
 *     não é lote) de até 20 caracteres (NUMERO_LOTE varchar(20)), fabricação e validade cadastradas no lote;
 *   - qLote = quantidade do item (a do documento), como o desktop digita.
 * Fora disso nada é gravado e volta um aviso explicando como informar.
 *
 * Rastro digitado no item (24/12/2026; nota de saída manual e faturar pedido): vale no lugar do que sairia dos lotes e
 * também para o produto que não controla lote. Sem a quantidade, vale a do item (o desktop, na ação "para todos os
 * produtos", repetia a mesma quantidade em todos). Conferido por `lerDigitado`, com o parâmetro ligado.
 * A linha some junto com a nota (chave estrangeira ON DELETE CASCADE em cad_nf).
 *
 * NF-e e NFC-e emitidas pelo SysNF (25/12/2026, docs/fiscal/rastreabilidade_nfe_nfce.md): o corpo da nota leva a linha
 * gravada ou, sem ela, TODOS os lotes do item (mvto_lotes_series), por `lotesParaNota`. Por isso o item de vários lotes
 * só gera aviso quando a nota não sai pelo SysNF.
 */

const P = () => bancoEmpresa.prefixo();
const dataIso = (v) => {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const t = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
const qtd = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/**
 * Regra pura: rastro de um item a partir dos lotes dele.
 *   lotes: [{ lote, serie, quantidade, fabricacao, validade }] (cadastro do lote), quantidade: do item, rotulo
 * Devolve { linha: { numeroLote, quantidade, fabricacao, validade } | null, aviso: '' }.
 */
function montarRastro({ lotes = [], quantidade = 0, rotulo = 'O item' } = {}) {
	const comLote = (lotes || []).filter((l) => String(l.lote || '').trim());
	if (!comLote.length) return { linha: null, aviso: '' };
	const comoInformar = 'informe a rastreabilidade do item antes de gravar a nota (ação "Rastreabilidade da NF-e") ou, com ela já gravada, pelo MaestriaTech desktop (nota fiscal > Alterar a rastreabilidade) antes de transmitir';
	// Séries do mesmo lote (controle "lote e série") contam como um lote só
	const numeros = new Set(comLote.map((l) => `${String(l.lote).trim().toLowerCase()}|${dataIso(l.fabricacao)}|${dataIso(l.validade)}`));
	if (numeros.size > 1 || comLote.length !== (lotes || []).length) {
		return { linha: null, aviso: `${rotulo} saiu de ${numeros.size > 1 ? numeros.size : lotes.length} lotes e a NF-e do MaestriaTech leva um rastro por item: ${comoInformar}.` };
	}
	const l = comLote[0];
	const numeroLote = String(l.lote).trim();
	if (numeroLote.length > 20) return { linha: null, aviso: `${rotulo}: o lote ${numeroLote} tem mais de 20 caracteres (limite do rastro da NF-e); ${comoInformar}.` };
	const fabricacao = dataIso(l.fabricacao);
	const validade = dataIso(l.validade);
	if (!fabricacao || !validade) {
		const falta = [!fabricacao && 'fabricação', !validade && 'validade'].filter(Boolean).join(' e ');
		return { linha: null, aviso: `${rotulo}: o lote ${numeroLote} não tem ${falta} no cadastro e a NF-e exige as duas datas no rastro; ${comoInformar}.` };
	}
	return { linha: { numeroLote, quantidade: Math.round((Number(quantidade) || 0) * 1000) / 1000, fabricacao, validade }, aviso: '' };
}

/**
 * Rastreabilidade do item no corpo da nota do SysNF. Pura.
 *   linha: a gravada em mvto_produtos_rastreabilidade { lote, quantidade, fabricacao, validade } (vale no lugar dos lotes)
 *   lotes: os do movimento do item [{ lote, quantidade (na unidade do documento), fabricacao, validade }]
 * Devolve { lotes: [{ lote, quantidade, fabricacao, validade }], aviso }. Faltando dado em um lote, o item vai sem a
 * rastreabilidade (nada é inventado nem enviado pela metade). Série sem número de lote não é lote.
 */
function lotesParaNota({ linha = null, lotes = [], rotulo = 'O item' } = {}) {
	const origem = linha ? [linha] : (lotes || []).filter((l) => String(l.lote || '').trim());
	if (!origem.length) return { lotes: [], aviso: '' };
	const sem = (motivo) => ({ lotes: [], aviso: `${rotulo} vai sem a rastreabilidade: ${motivo}.` });
	if (!linha && origem.length !== lotes.length) return sem('há série sem número de lote junto com lotes numerados');
	const juntos = new Map();
	for (const l of origem) {
		const r = { lote: String(l.lote || '').trim(), quantidade: Number(l.quantidade) || 0, fabricacao: dataIso(l.fabricacao), validade: dataIso(l.validade) };
		if (!r.lote) return sem('falta o número do lote');
		if (r.lote.length > 20) return sem(`o lote ${r.lote} tem mais de 20 caracteres`);
		const falta = [!r.fabricacao && 'fabricação', !r.validade && 'validade'].filter(Boolean).join(' e ');
		if (falta) return sem(`o lote ${r.lote} não tem a data de ${falta}`);
		// Séries do mesmo lote somam num lote só
		const chave = `${r.lote.toLowerCase()}|${r.fabricacao}|${r.validade}`;
		if (juntos.has(chave)) juntos.get(chave).quantidade += r.quantidade; else juntos.set(chave, r);
	}
	const lista = [...juntos.values()].map((r) => ({ ...r, quantidade: Math.round(r.quantidade * 1000) / 1000 }));
	const vazio = lista.find((r) => !(r.quantidade > 0));
	if (vazio) return sem(`a quantidade do lote ${vazio.lote} é menor que 0,001`);
	if (lista.length > 500) return sem(`são ${lista.length} lotes e a nota aceita até 500`);
	return { lotes: lista, aviso: '' };
}

/** Datas que a SEFAZ recusa (rejeições 870 e 877). hoje: AAAA-MM-DD. Pura. */
function conferirDatas(lotes, { rotulo = 'Item', hoje } = {}) {
	const erros = [];
	for (const l of lotes || []) {
		if (l.validade < l.fabricacao) erros.push(`${rotulo}: a validade do lote ${l.lote} é anterior à fabricação. Corrija as datas do lote.`);
		if (hoje && l.fabricacao > hoje) erros.push(`${rotulo}: a data de fabricação do lote ${l.lote} é futura. Corrija as datas do lote.`);
	}
	return erros;
}

const PARAMETRO_DESLIGADO = 'a rastreabilidade da NF-e só é informada com "Informar rastreabilidade nas vendas" ligado em Parâmetros do sistema > Lotes e séries';

/** Data AAAA-MM-DD que existe no calendário, a partir de 1901; senão ''. */
function dataValida(v) {
	const t = String(v || '').trim().slice(0, 10);
	const d = /^\d{4}-\d{2}-\d{2}$/.test(t) && t >= '1901-01-01' ? new Date(`${t}T00:00:00Z`) : null;
	return d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : '';
}

/**
 * Lê o rastro digitado no item: { lote, quantidade? (vazia = a do item), fabricacao, validade }. Pura.
 *   quantidade: do item no documento; ligado: o parâmetro está ligado
 * Devolve { linha: { numeroLote, quantidade, fabricacao, validade } | null (nada digitado ou com erro), erros, avisos }.
 */
function lerDigitado(v, { quantidade = 0, rotulo = 'Item', ligado = true } = {}) {
	const vazio = { linha: null, erros: [], avisos: [] };
	if (v === undefined || v === null) return vazio;
	if (typeof v !== 'object' || Array.isArray(v)) return { ...vazio, erros: [`${rotulo}: rastreabilidade inválida (informe um lote por item)`] };
	const t = (x) => String(x === undefined || x === null ? '' : x).trim();
	const numeroLote = t(v.lote);
	if (!numeroLote && !t(v.fabricacao) && !t(v.validade)) return vazio;
	if (!ligado) return { ...vazio, erros: [`${rotulo}: ${PARAMETRO_DESLIGADO}.`] };
	const erros = [];
	if (!numeroLote) erros.push(`${rotulo}: informe o número do lote da rastreabilidade.`);
	else if (numeroLote.length > 20) erros.push(`${rotulo}: o número do lote da rastreabilidade tem mais de 20 caracteres (limite da NF-e).`);
	const fabricacao = dataValida(v.fabricacao);
	const validade = dataValida(v.validade);
	if (!fabricacao) erros.push(`${rotulo}: informe a data de fabricação do lote ${numeroLote} (a NF-e exige).`);
	if (!validade) erros.push(`${rotulo}: informe a data de validade do lote ${numeroLote} (a NF-e exige).`);
	if (fabricacao && validade && validade < fabricacao) erros.push(`${rotulo}: a validade do lote ${numeroLote} é anterior à fabricação.`);
	const doItem = Number(quantidade) || 0;
	const q = t(v.quantidade) === '' ? doItem : Number(t(v.quantidade).replace(',', '.'));
	const arredondada = Math.round(q * 1000) / 1000;
	if (!(arredondada > 0) || arredondada > 99999999) erros.push(`${rotulo}: a quantidade do lote da rastreabilidade deve ser maior que zero.`);
	if (erros.length) return { linha: null, erros, avisos: [] };
	const avisos = arredondada > doItem + 0.0005 ? [`${rotulo}: a rastreabilidade ficou com ${qtd(arredondada)} e o item tem ${qtd(doItem)}. Confira antes de transmitir.`] : [];
	return { linha: { numeroLote, quantidade: arredondada, fabricacao, validade }, erros, avisos };
}

/** Rastros digitados, em texto, para o log de alterações. itens: [{ numero, rastro }]. Pura. */
function descrever(itens) {
	const br = (d) => d.split('-').reverse().join('/');
	return (itens || []).filter((i) => i.rastro)
		.map((i) => `Item ${i.numero}: lote ${i.rastro.numeroLote}, ${qtd(i.rastro.quantidade)}, fabricação ${br(i.rastro.fabricacao)}, validade ${br(i.rastro.validade)}`).join(' | ');
}

/** parametros.INFORMAR_RASTREABILIDADE_VENDAS = 'S'? (cache na transação) */
async function ativo(transaction) {
	const estado = transaction.__rastroNfe || (transaction.__rastroNfe = {});
	if (estado.ativo !== undefined) return estado.ativo;
	const [p] = await transaction.sequelize.query(`SELECT INFORMAR_RASTREABILIDADE_VENDAS v FROM ${P()}_principal.parametros LIMIT 1`,
		{ type: QueryTypes.SELECT, transaction }).catch(() => [null]);
	estado.ativo = String((p && p.v) || 'N').toUpperCase() === 'S';
	return estado.ativo;
}

/**
 * Grava o rastro do item (mvto_produtos_rastreabilidade) na mesma transação da nota, quando o parâmetro está ligado.
 *   { nota, item, entSai, quantidade, lotes: [{ lote_serie | loteSerie }] (os gravados pela rotina de estoque), rotulo,
 *     digitado: linha de `lerDigitado` (vale no lugar dos lotes, mesmo sem movimentar o estoque) }
 * Devolve { gravado: bool, aviso: '' }.
 */
async function gravarDoItem({ nota, item, entSai, quantidade, lotes, rotulo, digitado = null }, { transaction }) {
	if (digitado) {
		await inserir({ nota, item, linha: digitado }, transaction);
		return { gravado: true, aviso: '' };
	}
	if (String(entSai || '').toUpperCase() !== 'S' || !Array.isArray(lotes) || !lotes.length) return { gravado: false, aviso: '' };
	if (!(await ativo(transaction))) return { gravado: false, aviso: '' };
	const ids = [...new Set(lotes.map((l) => Number(l.lote_serie || l.loteSerie) || 0).filter(Boolean))];
	if (!ids.length) return { gravado: false, aviso: '' };
	const cadastro = await transaction.sequelize.query(`SELECT CODIGO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE,
			IF(DATA_FABRIC > '1900-01-01', DATE_FORMAT(DATA_FABRIC, '%Y-%m-%d'), NULL) FABRIC,
			IF(DATA_VALID > '1900-01-01', DATE_FORMAT(DATA_VALID, '%Y-%m-%d'), NULL) VALID
		FROM ${P()}_publico.lotes_series WHERE CODIGO IN (:ids)`, { type: QueryTypes.SELECT, replacements: { ids }, transaction });
	const porId = new Map(cadastro.map((c) => [Number(c.CODIGO), c]));
	const lista = ids.map((id) => porId.get(id)).filter(Boolean).map((c) => ({ lote: c.LOTE, serie: c.SERIE, fabricacao: c.FABRIC, validade: c.VALID }));
	const { linha, aviso } = montarRastro({ lotes: lista, quantidade, rotulo: rotulo || `O item ${item} (quantidade ${qtd(quantidade)})` });
	if (!linha) {
		// Vários lotes completos: pelo SysNF a nota leva todos (a tabela guarda só um por item, por causa do desktop)
		const completos = aviso && lista.length > 1 && lotesParaNota({ lotes: lista.map((l) => ({ ...l, quantidade: 1 })) }).lotes.length > 0;
		return { gravado: false, aviso: completos && (await saiPeloSysnf(nota, transaction)) ? '' : aviso };
	}
	await inserir({ nota, item, linha }, transaction);
	return { gravado: true, aviso: '' };
}

/** A nota é de uma série NF-e/NFC-e que a empresa emite pelo SysNF? (cache na transação; base sem as colunas = não) */
async function saiPeloSysnf(nota, transaction) {
	const estado = transaction.__rastroNfe || (transaction.__rastroNfe = {});
	if (!estado.sysnf) estado.sysnf = new Map();
	if (estado.sysnf.has(nota)) return estado.sysnf.get(nota);
	const [l] = await transaction.sequelize.query(`SELECT TRIM(S.MODELO) MODELO, TRIM(E.SYSNF_URL) URL, E.SYSNF_TIPOS TIPOS
		FROM ${P()}_principal.cad_nf N JOIN ${P()}_principal.series S ON S.CODIGO = N.SERIE JOIN ${P()}_principal.empresas E ON E.FILIAL = N.FILIAL
		WHERE N.CODIGO = :nota`, { type: QueryTypes.SELECT, replacements: { nota: Number(nota) }, transaction }).catch(() => [null]);
	const tipo = { 55: 'nfe', 65: 'nfce' }[l && l.MODELO];
	const sim = !!(tipo && l.URL && String(l.TIPOS || '').toLowerCase().split(/[,;\s]+/).includes(tipo));
	estado.sysnf.set(nota, sim);
	return sim;
}

async function inserir({ nota, item, linha }, transaction) {
	await transaction.sequelize.query(`INSERT INTO ${P()}_principal.mvto_produtos_rastreabilidade
			(NOTA_FISCAL_ID, ITEM, NUMERO_LOTE, QUANTIDADE_LOTE, DATA_FABRICACAO, DATA_VALIDADE)
		VALUES (:nota, :item, :numero, :quantidade, :fabricacao, :validade)`, {
		replacements: { nota: Number(nota), item: Number(item), numero: linha.numeroLote, quantidade: linha.quantidade, fabricacao: linha.fabricacao, validade: linha.validade },
		transaction,
	});
}

/** Rastros gravados na nota: Map ITEM → { lote, quantidade, fabricacao, validade }. */
async function daNota(nota) {
	const linhas = await require('./baixa/banco').consultar(`SELECT ITEM, TRIM(NUMERO_LOTE) LOTE, QUANTIDADE_LOTE,
			IF(DATA_FABRICACAO > '1900-01-01', DATE_FORMAT(DATA_FABRICACAO, '%Y-%m-%d'), NULL) FABRICACAO,
			IF(DATA_VALIDADE > '1900-01-01', DATE_FORMAT(DATA_VALIDADE, '%Y-%m-%d'), NULL) VALIDADE
		FROM ${P()}_principal.mvto_produtos_rastreabilidade WHERE NOTA_FISCAL_ID = :nota ORDER BY ITEM, ID`, { nota: Number(nota) });
	return new Map(linhas.map((l) => [Number(l.ITEM), { lote: l.LOTE || '', quantidade: Number(l.QUANTIDADE_LOTE) || 0, fabricacao: l.FABRICACAO, validade: l.VALIDADE }]));
}

module.exports = { montarRastro, lotesParaNota, conferirDatas, daNota, lerDigitado, descrever, gravarDoItem, ativo };
