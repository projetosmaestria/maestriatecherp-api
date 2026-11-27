const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Leituras da Separação de Faturamento: opções da tela (empresas liberadas, transações e séries), a lista dos
 * faturamentos (ExibirDados do TForm_SeparacaoFatur) e o detalhe com as abas do desktop (dados principais e NF-e),
 * os itens com as quantidades (TForm_SeparFatur) e as expedições em que o faturamento está.
 * ctx: { filiais (condição para n.FILIAL), filiaisEmpresa (para e.FILIAL), filiaisLista (null = todas) }.
 */

const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;
const comBancos = (sql) => sql.replace(/\{PRI\}/g, b.PRI()).replace(/\{PUB\}/g, b.PUB());

/** Casas decimais da quantidade (DEC_QTDE do desktop: a da transação ou a da empresa para o tipo). */
const CASAS_QTDE = `IF(tr.DECIMAL_PROD_QTDE > (-1), tr.DECIMAL_PROD_QTDE,
	(CASE tr.TIPO WHEN 'V' THEN e.DECIMAL_PROD_QTDE_VENDAS WHEN 'C' THEN e.DECIMAL_PROD_QTDE_COMPRAS ELSE e.DECIMAL_PROD_QTDE END))`;

const fonte = () => `FROM ${b.PRI()}.cad_nf n
	LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = n.FILIAL
	LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE
	LEFT JOIN ${b.PRI()}.transacoes tr ON tr.FILIAL = n.FILIAL AND tr.CODIGO = n.TRANSACAO
	LEFT JOIN ${b.PUB()}.cad_clie c ON n.CLI_FOR = 'C' AND c.CODIGO = n.CODIGO_CLI_FOR
	LEFT JOIN ${b.PUB()}.cad_forn f ON n.CLI_FOR = 'F' AND f.CODIGO = n.CODIGO_CLI_FOR
	LEFT JOIN ${b.PUB()}.cad_veic v ON v.CODIGO = n.VEICULO AND n.VEICULO <> 0`;

const COLUNAS = `n.CODIGO AS id, n.FILIAL AS empresa, TRIM(e.NOME_REDUZ) AS empresa_nome, n.SERIE AS serie, TRIM(s.NOME) AS serie_nome, n.NUMERO_NF AS numero,
	${DATA('n.DATA_SAIDA_ENTRADA')} AS saida, ${DATA('n.DATA_EMISSAO')} AS emissao, n.CLI_FOR AS cli_for, n.CODIGO_CLI_FOR AS codigo_cli_for,
	TRIM(IF(n.CLI_FOR = 'C', c.NOME, f.RAZAO_SOCIAL)) AS nome, n.TRANSACAO AS transacao, TRIM(tr.NOME) AS transacao_nome, tr.TIPO AS tipo,
	n.TOTAL_PRODUTOS AS total_produtos, n.TOTAL_SERVICOS AS total_servicos, n.DESC_PROD AS desc_prod, n.DESC_SERV AS desc_serv, n.TOTAL_NF AS total,
	n.SIT_EXPED AS sit_exped, n.SIT_SEPAR AS sit_separ, n.PEDIDO AS pedido, TRIM(v.PLACA) AS placa, ${CASAS_QTDE} AS casas_qtde`;

/** Linha da lista para a tela. */
function paraTela(l) {
	const num = (v) => Number(v) || 0;
	return {
		id: num(l.id), empresa: num(l.empresa), empresa_nome: l.empresa_nome || '', serie: num(l.serie), serie_nome: l.serie_nome || '', numero: num(l.numero),
		faturamento: regras.numeroFaturamento(l.serie_nome, l.numero), saida: l.saida || '', emissao: l.emissao || '',
		cli_for: l.cli_for, codigo_cli_for: num(l.codigo_cli_for), nome: l.nome || '', transacao: num(l.transacao), transacao_nome: l.transacao_nome || '',
		tipo: l.tipo || '', tipo_nome: t.TIPOS[l.tipo] || '', total_produtos: b.r2(l.total_produtos), total_servicos: b.r2(l.total_servicos),
		desc_prod: b.r2(l.desc_prod), desc_serv: b.r2(l.desc_serv), total: b.r2(l.total),
		sit_exped: l.sit_exped || 'N', sit_exped_nome: t.SITUACOES_EXPEDICAO[l.sit_exped] || '', sit_separ: l.sit_separ || 'N', sit_separ_nome: t.SITUACOES_SEPARACAO[l.sit_separ] || '',
		pedido: num(l.pedido), placa: l.placa || '', casas_qtde: Math.min(Math.max(num(l.casas_qtde), 0), 6),
		pode_separar: l.sit_exped !== 'I', pode_estornar: ['P', 'I'].includes(l.sit_exped),
	};
}

/** Empresas liberadas, transações (de saída com produtos) e séries das empresas liberadas, tipos e situações. */
async function opcoes({ filiaisEmpresa }) {
	const hoje = b.agora().data;
	const filtroEmpresa = (col) => filiaisEmpresa.replace(/e\.FILIAL/g, col);
	const [empresas, transacoes, series] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${filiaisEmpresa} ORDER BY e.FILIAL`),
		b.consultar(`SELECT tr.FILIAL AS empresa, tr.CODIGO AS codigo, TRIM(tr.NOME) AS nome, tr.TIPO AS tipo FROM ${b.PRI()}.transacoes tr
			WHERE tr.CODIGO <> 0 AND tr.ENT_SAI = 'S' AND tr.PRODUTOS = 'S' AND tr.TIPO IN ('D', 'O', 'T', 'V') ${filtroEmpresa('tr.FILIAL')} ORDER BY tr.FILIAL, tr.NOME`),
		b.consultar(`SELECT s.CODIGO AS codigo, s.FILIAL AS empresa, TRIM(s.NOME) AS nome FROM ${b.PRI()}.series s WHERE 1 = 1 ${filtroEmpresa('s.FILIAL')} ORDER BY s.FILIAL, s.NOME`),
	]);
	const p2 = (n, k = 2) => String(n).padStart(k, '0');
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${p2(e.codigo)} - ${e.nome || ''}` })),
		transacoes: transacoes.map((x) => ({ valor: `${x.empresa}-${x.codigo}`, empresa: Number(x.empresa), tipo: x.tipo, texto: `${p2(x.empresa)}/${p2(x.codigo, 3)} - ${x.nome}` })),
		series: series.map((s) => ({ codigo: Number(s.codigo), empresa: Number(s.empresa), texto: `${p2(s.empresa)}/${s.nome}` })),
		tipos: t.TIPOS, situacoes_expedicao: t.SITUACOES_EXPEDICAO, situacoes_separacao: t.SITUACOES_SEPARACAO, periodo: { de: hoje, ate: hoje },
	};
}

/** Lista paginada (ou até LIMITE_EXPORTACAO com limit -1), o total e o total por situação da expedição. */
async function listar(q, ctx) {
	const f = regras.normalizarFiltros(q, b.agora().data);
	const todas = await b.consultar(`SELECT FILIAL AS empresa, CODIGO AS codigo, TIPO AS tipo FROM ${b.PRI()}.transacoes
		WHERE ENT_SAI = 'S' AND PRODUTOS = 'S' AND TIPO IN ('D', 'O', 'T', 'V')`);
	const { where, params } = regras.condicoes(f, regras.transacoesDoFiltro(todas.map((x) => ({ ...x, empresa: Number(x.empresa), codigo: Number(x.codigo) })), f));
	const w = comBancos(where);
	// A contagem e a página só juntam o que o filtro e a ordem usam (cliente/fornecedor/veículo com busca por texto
	// ou ordem pelo nome); os dados completos são lidos só para os códigos da página
	const comNomes = f.texto.length || f.ordem.campo === 'cliente';
	const enxuta = `FROM ${b.PRI()}.cad_nf n${comNomes ? `
		LEFT JOIN ${b.PUB()}.cad_clie c ON n.CLI_FOR = 'C' AND c.CODIGO = n.CODIGO_CLI_FOR
		LEFT JOIN ${b.PUB()}.cad_forn f ON n.CLI_FOR = 'F' AND f.CODIGO = n.CODIGO_CLI_FOR
		LEFT JOIN ${b.PUB()}.cad_veic v ON v.CODIGO = n.VEICULO AND n.VEICULO <> 0` : ''}`;
	const pagina = f.limit === -1 ? `LIMIT ${t.LIMITE_EXPORTACAO}` : `LIMIT ${f.limit} OFFSET ${f.offset}`;
	const ordem = regras.ordenacao(f).replace(/nome/, "IF(n.CLI_FOR = 'C', c.NOME, f.RAZAO_SOCIAL)");
	const [[cont], ids] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total, SUM(n.TOTAL_NF) AS valor ${enxuta} WHERE ${w} ${ctx.filiais}`, params),
		b.consultar(`SELECT n.CODIGO AS id ${enxuta} WHERE ${w} ${ctx.filiais} ORDER BY ${ordem} ${pagina}`, params),
	]);
	const linhas = ids.length ? await b.consultar(`SELECT ${COLUNAS} ${fonte()} WHERE n.CODIGO IN (:ids) ORDER BY ${ordem}`, { ids: ids.map((x) => x.id) }) : [];
	return { total: Number(cont.total) || 0, valor: b.r2(cont.valor), data: linhas.map(paraTela), filtros: { de: f.de, ate: f.ate } };
}

/** Cabeçalho do faturamento (404 quando não existe, está fora da tela ou é de empresa não liberada). */
async function lerFaturamento(id, ctx, { tr = null, travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${COLUNAS}, n.CANCELADA AS cancelada, e.SEPAR_AUTO_EXPED AS separacao_automatica, tr.ENT_SAI AS ent_sai, tr.PRODUTOS AS produtos
		${fonte()} WHERE n.CODIGO = :id ${ctx.filiais}${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!l || l.cancelada !== 'N' || l.ent_sai !== 'S' || l.produtos !== 'S' || !t.TIPOS[l.tipo]) {
		throw new ErroBaixa(404, 'Faturamento não encontrado na separação (cancelado, sem produtos ou de uma empresa não liberada para você).');
	}
	return { ...paraTela(l), separacao_automatica: l.separacao_automatica === 'S' };
}

/** Itens do faturamento na unidade base (mvto_produtos TIPO "F") com os dados do produto. */
async function lerItens(id, tr = null, { travar = false } = {}) {
	return b.consultar(`SELECT mp.ITEM AS item, mp.PRODUTO AS produto, TRIM(mp.UNIDADE) AS unidade, mp.FATOR_QTDE AS fator_qtde, mp.QUANTIDADE AS quantidade,
		mp.QTDE_SEPARADA AS qtde_separada, mp.QTDE_EXPEDIDA AS qtde_expedida, TRIM(p.NUM_FABRICANTE) AS codigo_barras, TRIM(p.NUM_ORIGINAL) AS referencia,
		TRIM(p.OUTRO_COD) AS outro_codigo, TRIM(p.DESCRICAO) AS descricao
		FROM ${b.PRI()}.mvto_produtos mp LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = mp.PRODUTO
		WHERE mp.TIPO = 'F' AND mp.CHAVE_MVTO = :id ORDER BY mp.ITEM${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) }, tr);
}

/** Expedições em que o faturamento está (fatur_exped), com a situação e o que foi expedido nelas. */
async function lerExpedicoes(id, tr = null) {
	const l = await b.consultar(`SELECT fe.EXPED AS codigo, ex.SITUACAO AS situacao, DATE_FORMAT(ex.DATA_HORA_CADASTRO, '%Y-%m-%d %H:%i') AS cadastro,
		DATE_FORMAT(ex.DATA_HORA_EXPEDICAO, '%Y-%m-%d %H:%i') AS expedicao,
		(SELECT COUNT(*) FROM ${b.PRI()}.prod_fatur_exped pf WHERE pf.EXPED = fe.EXPED AND pf.FATUR = fe.FATUR) AS itens
		FROM ${b.PRI()}.fatur_exped fe LEFT JOIN ${b.PRI()}.expedicoes ex ON ex.CODIGO = fe.EXPED WHERE fe.FATUR = :id ORDER BY fe.EXPED`, { id: Number(id) }, tr);
	return l.map((x) => ({
		codigo: Number(x.codigo), situacao: x.situacao || '', situacao_nome: t.SITUACOES_EXPEDICOES[x.situacao] || 'Expedição não encontrada',
		cadastro: x.cadastro && !x.cadastro.startsWith('0000') ? x.cadastro : '', expedicao: x.expedicao && !x.expedicao.startsWith('0000') ? x.expedicao : '', itens: Number(x.itens) || 0,
	}));
}

/** Dados das abas do desktop: observações, origem/permuta e a NF-e. */
async function lerAbas(id, tr = null) {
	const [l] = await b.consultar(`SELECT n.OBSERVACOES AS observacoes, n.NF_DEVOLVIDA AS nf_devolvida, n.PERMUTA_CREDITO AS permuta, TRIM(n.CHAVE_NFE) AS chave,
		n.SITUACAO_NFE AS situacao_nfe, n.AMBIENTE_NFE AS ambiente, TRIM(n.ULT_MOTIVO_NFE) AS ultimo_motivo, n.PROTOCOLO_NFE AS protocolo,
		ns.NUMERO_NF AS origem_numero, TRIM(so.NOME) AS origem_serie
		FROM ${b.PRI()}.cad_nf n
		LEFT JOIN ${b.PRI()}.cad_nf ns ON ns.CODIGO = IF(n.NF_DEVOLVIDA > 0, n.NF_DEVOLVIDA, n.PERMUTA_CREDITO) AND IF(n.NF_DEVOLVIDA > 0, n.NF_DEVOLVIDA, n.PERMUTA_CREDITO) > 0
		LEFT JOIN ${b.PRI()}.series so ON so.CODIGO = ns.SERIE
		WHERE n.CODIGO = :id`, { id: Number(id) }, tr);
	const obs = Buffer.isBuffer(l.observacoes) ? l.observacoes.toString('latin1') : String(l.observacoes || '');
	const limpo = (v) => (v && String(v) !== '0' ? String(v) : '');
	return {
		observacoes: obs.trim(),
		origem: l.origem_numero ? { tipo: Number(l.nf_devolvida) > 0 ? 'Faturamento de origem' : 'Faturamento de permuta', faturamento: regras.numeroFaturamento(l.origem_serie, l.origem_numero) } : null,
		nfe: {
			chave: limpo(l.chave), situacao: t.SITUACOES_NFE[l.situacao_nfe] || 'Não emitida',
			ambiente: { 1: 'Produção', 2: 'Homologação' }[Number(l.ambiente)] || '', protocolo: limpo(l.protocolo), ultimo_motivo: limpo(l.ultimo_motivo),
		},
	};
}

/** Detalhe para a prévia e a separação: faturamento, abas, itens (na unidade da tela) e expedições. */
async function detalhe(id, ctx) {
	const fat = await lerFaturamento(id, ctx);
	const [abas, itens, expedicoes] = await Promise.all([lerAbas(fat.id), lerItens(fat.id), lerExpedicoes(fat.id)]);
	const naTela = itens.map((i) => ({
		...regras.itemParaTela(i), produto: Number(i.produto), descricao: i.descricao || '', unidade: i.unidade || '',
		codigo_barras: i.codigo_barras || '', referencia: i.referencia || '', outro_codigo: i.outro_codigo || '',
	}));
	const soma = (k) => regras.arredondar(naTela.reduce((s, i) => s + i[k], 0));
	return {
		...fat, ...abas, expedicoes,
		itens: naTela,
		totais: { quantidade: soma('quantidade'), expedida: soma('expedida'), separada: soma('separada'), por_separar: soma('por_separar') },
	};
}

module.exports = { opcoes, listar, lerFaturamento, lerItens, lerExpedicoes, detalhe };
