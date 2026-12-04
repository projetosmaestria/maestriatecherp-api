const { ErroBaixa } = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras puras da Consulta CTE: filtros (os do desktop), a montagem do WHERE e o que impede excluir um CT-e.
 *
 * Correções em relação ao desktop:
 *   - busca e filtros com parâmetros (o desktop montava o SQL com o texto digitado);
 *   - só as empresas liberadas ao usuário;
 *   - exclusão só de CT-e não transmitido ou rejeitado (o desktop deixava excluir transmitido/pendente, que a SEFAZ
 *     ainda pode autorizar, e denegado, cujo número fica usado), numa transação, com os eventos e os títulos em aberto;
 *     título baixado continua impedindo, como no desktop.
 */

const texto = (v) => String(v ?? '').trim();
const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataIso = (v) => {
	const s = texto(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : '';
};
const exigir = (c, msg) => { if (!c) throw new ErroBaixa(422, msg); };

const ORDENACOES = {
	codigo: 'c.ID_CTE', numero: 'c.NUMERO_CTE', emissao: 'c.DATA_EMISSAO', saida: 'c.DATA_SAIDA_ENTRADA', empresa: 'c.LIG_ID_FILIAL',
	tomador: 'toma.NOME', remetente: 'reme.NOME', destinatario: 'dest.NOME', situacao: 'c.SITUACAO_CTE', total_prestacao: 'c.TOTAL_PRESTACAO_SERVICO',
	total_carga: 'c.TOTAL_CARGA',
};

/**
 * Filtros: texto, empresa, período da data de saída (padrão: últimos 30 dias, como o desktop; sem_periodo=S: todos), transação
 * ("filial-código"), série (código), cancelamento e situações (lista; vazia = todas as do desktop). Ordem e página.
 */
function normalizarFiltros(q = {}, hoje = new Date()) {
	const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - t.DIAS_PADRAO);
	const busca = texto(q.texto).slice(0, 60);
	// sem_periodo=S: todas as datas (a tela manda quando o usuário limpa as duas datas; parâmetro vazio não chega)
	const semPeriodo = texto(q.sem_periodo).toUpperCase() === 'S';
	const de = semPeriodo ? '' : q.de === undefined ? iso(inicio) : dataIso(q.de);
	const ate = semPeriodo ? '' : q.ate === undefined ? iso(hoje) : dataIso(q.ate);
	exigir(!(de && ate) || de <= ate, 'A data inicial é maior que a final.');
	const [filialTr, codigoTr] = texto(q.transacao).split('-').map(Number);
	const pedidas = texto(q.situacoes).toUpperCase().split(',').map(texto).filter((s) => t.SITUACOES_FILTRO[s]);
	let ordem = { campo: 'codigo', direcao: 'desc' };
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		if (o && ORDENACOES[o.campo]) ordem = { campo: o.campo, direcao: o.ordem === 'asc' ? 'asc' : 'desc' };
	} catch (e) { /* ordem inválida: a do desktop (mais recente primeiro) */ }
	const limit = Number(q.limit);
	return {
		texto: busca, empresa: Number(q.empresa) || 0, de, ate,
		transacao: filialTr > 0 && codigoTr > 0 ? { filial: filialTr, codigo: codigoTr } : null,
		serie: Number(q.serie) || 0, cancelamento: t.CANCELAMENTO[q.cancelamento] ? q.cancelamento : 'todas',
		situacoes: pedidas.length ? pedidas : Object.keys(t.SITUACOES_FILTRO), ordem,
		offset: Math.max(0, Number(q.offset) || 0), limit: limit === -1 ? -1 : Math.min(Math.max(limit || 50, 1), t.LIMITE_PAGINA),
	};
}

/** WHERE da lista (aliases da fonte do Relatório CTE: c, toma, emit, reme, dest, tr). */
function condicoes(f) {
	const cond = ['c.ID_CTE <> 0'];
	const params = {};
	if (f.texto) {
		// Os campos de busca do desktop (o município de envio/fim vem pelo código IBGE, buscado à parte)
		cond.push(`(CAST(c.NUMERO_CTE AS CHAR) LIKE :texto OR reme.NOME LIKE :texto OR emit.NOME LIKE :texto OR dest.NOME LIKE :texto
			OR toma.NOME LIKE :texto OR tr.NOME LIKE :texto OR c.CHAVE_CTE LIKE :texto${f.municipios && f.municipios.length ? ' OR c.COD_MUN_ENVIO IN (:municipios) OR c.COD_MUN_FIM IN (:municipios)' : ''})`);
		params.texto = `%${f.texto}%`;
		if (f.municipios && f.municipios.length) params.municipios = f.municipios;
	}
	if (f.empresa) { cond.push('c.LIG_ID_FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.de) { cond.push('c.DATA_SAIDA_ENTRADA >= :de'); params.de = f.de; }
	if (f.ate) { cond.push('c.DATA_SAIDA_ENTRADA <= :ate'); params.ate = f.ate; }
	if (f.transacao) { cond.push('c.LIG_ID_FILIAL = :trFilial AND c.LIG_ID_TRANSACAO = :trCodigo'); Object.assign(params, { trFilial: f.transacao.filial, trCodigo: f.transacao.codigo }); }
	if (f.serie) { cond.push('c.LIG_ID_SERIE = :serie'); params.serie = f.serie; }
	if (f.cancelamento === 'canceladas') cond.push(`c.CANCELADA = 'S'`);
	if (f.cancelamento === 'nao_canceladas') cond.push(`c.CANCELADA = 'N'`);
	cond.push('c.SITUACAO_CTE IN (:situacoes)');
	params.situacoes = [...t.SITUACOES_SEMPRE, ...f.situacoes];
	return { where: cond.join(' AND '), params };
}

const ordenacao = (f) => `${ORDENACOES[f.ordem.campo]} ${f.ordem.direcao === 'asc' ? 'ASC' : 'DESC'}, c.ID_CTE ${f.ordem.direcao === 'asc' ? 'ASC' : 'DESC'}`;

/**
 * Por que o CT-e não pode ser excluído (lista vazia = pode). cte = { situacao, cancelada }; titulos = [{ codigo,
 * baixado }] das parcelas.
 */
function bloqueiosExclusao(cte, titulos = []) {
	const motivos = [];
	if (cte.cancelada || cte.situacao === 'C') motivos.push('está cancelado');
	else if (cte.situacao === 'A') motivos.push('já foi autorizado pela SEFAZ (cancele pelo MaestriaTech desktop)');
	else if (cte.situacao === 'D') motivos.push('foi denegado pela SEFAZ (o número fica usado)');
	else if (!t.EXCLUIVEIS.includes(cte.situacao)) motivos.push('foi transmitido e aguarda o retorno da SEFAZ (consulte a situação pelo MaestriaTech desktop)');
	const baixados = titulos.filter((x) => x.baixado).map((x) => x.codigo);
	if (baixados.length) motivos.push(`tem título recebido (${baixados.join(', ')}): estorne a baixa antes`);
	return motivos;
}

module.exports = { normalizarFiltros, condicoes, ordenacao, bloqueiosExclusao, ORDENACOES };
