const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Expedições (SAX desktop: VENDAS/Expedicoes.pas, CadExpedicao.pas, ExpedicoesPendentes.pas e RelExpedicoes.pas,
 * permissão 356). Funções puras: conferência dos dados da expedição, dos filtros da busca de notas e do relatório, o que
 * cada situação permite e as situações da nota na entrega. Quem lê e grava é consulta.js / gravacao.js / entrega.js.
 *
 * A expedição fica em principal.expedicoes (responsável, vendedor, transportadora, veículo, características de peso e
 * volume e a situação A = aguardando entrega / E = entregue). As notas ficam em fatur_exped, com a sequência de entrega.
 */

const MAX_NOTAS = 5000;
const MAX_DIAS_BUSCA = 1100;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(texto(v)) ? texto(v) : '');
const sim = (v) => v === true || v === 'S' || v === '1' || v === 1;
const dias = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

/** Situação da expedição permite a ação? (tabelas.ACOES) */
const permite = (acao, situacao) => (t.ACOES[acao] || []).includes(situacao);

/** Lança 409 quando a situação da expedição não permite a ação, com o texto do desktop. */
function exigir(acao, expedicao) {
	if (permite(acao, expedicao.SITUACAO)) return;
	const mensagens = {
		alterar: 'Não é possível alterar uma expedição já entregue.',
		entregar: 'Esta expedição já foi entregue.',
		aguardar: 'Esta expedição já está aguardando entrega.',
		excluir: 'Não é possível excluir uma expedição que não esteja aguardando entrega.',
	};
	throw erro(409, mensagens[acao] || 'Ação não permitida nesta situação da expedição.');
}

/**
 * Dados da expedição conferidos e normalizados a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * notas: na ordem de entrega (a posição na lista vira a sequência). Devolve { colunas, notas }.
 */
function normalizar(d) {
	const p = [];
	const colunas = {
		RESPONSAVEL: inteiro(d.responsavel), VENDEDOR: inteiro(d.vendedor), TRANSPORTADORA: inteiro(d.transportadora), VEICULO: inteiro(d.veiculo),
		CARACTERISTICA_PESO: inteiro(d.caracteristica_peso), CARACTERISTICA_VOLUME: inteiro(d.caracteristica_volume),
	};
	if (!colunas.RESPONSAVEL) p.push('É necessário informar o responsável.');
	if (colunas.VEICULO && !colunas.TRANSPORTADORA) p.push('Informe a transportadora do veículo.');
	const notas = [...new Set((Array.isArray(d.notas) ? d.notas : []).map(inteiro).filter((n) => n > 0))];
	if (!notas.length) p.push('É necessário selecionar ao menos 1 (um) faturamento.');
	if (notas.length > MAX_NOTAS) p.push(`A expedição vai até ${MAX_NOTAS.toLocaleString('pt-BR')} notas.`);
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, notas };
}

const primeiroDoMes = (hoje) => `${hoje.slice(0, 8)}01`;

/**
 * Filtros da busca de notas para a expedição (ExibirDados do TCad_Expedicao), conferidos. Datas em AAAA-MM-DD; sem
 * período, do primeiro dia do mês até hoje, como o desktop. Lança 422 com o período invertido ou longo demais.
 */
function filtrosNotas(q = {}, hoje = b.agora().data) {
	const tipo = texto(q.tipo).toUpperCase();
	const f = {
		emissao_de: data(q.emissao_de) || primeiroDoMes(hoje), emissao_ate: data(q.emissao_ate) || hoje,
		filial: inteiro(q.filial), tipo: t.TIPOS_TRANSACAO[tipo] ? tipo : '', transacao: inteiro(q.transacao), serie: inteiro(q.serie),
		regiao: inteiro(q.regiao), subregiao: inteiro(q.subregiao), transportadora: inteiro(q.transportadora), vendedor: inteiro(q.vendedor),
		marca: inteiro(q.marca), codigo_interno: texto(q.codigo_interno).slice(0, 60),
		caracteristica_peso: inteiro(q.caracteristica_peso), caracteristica_volume: inteiro(q.caracteristica_volume),
		texto: texto(q.texto).slice(0, 100), expedicao: inteiro(q.expedicao),
	};
	if (f.emissao_de > f.emissao_ate) throw erro(422, 'O período de emissão está invertido: a data inicial é depois da final.');
	if (dias(f.emissao_de, f.emissao_ate) > MAX_DIAS_BUSCA) throw erro(422, `O período de emissão vai até ${MAX_DIAS_BUSCA.toLocaleString('pt-BR')} dias.`);
	return f;
}

/** Filtros do relatório de expedições (TRel_Expedicoes), conferidos. */
function filtrosRelatorio(q = {}) {
	const f = {
		filial: inteiro(q.filial), de: data(q.de), ate: data(q.ate), situacao: t.SITUACOES[texto(q.situacao).toUpperCase()] ? texto(q.situacao).toUpperCase() : '',
		responsavel: inteiro(q.responsavel), transportadora: inteiro(q.transportadora), regiao: inteiro(q.regiao), subregiao: inteiro(q.subregiao),
		expedicao: inteiro(q.expedicao), agrupar: t.AGRUPAMENTOS_RELATORIO[q.agrupar] ? q.agrupar : 'produto',
	};
	if (f.de && f.ate && f.de > f.ate) throw erro(422, 'O período está invertido: a data inicial é depois da final.');
	return f;
}

/** Situação da expedição da nota depois da entrega: algum item ainda não expedido por inteiro = parcial. */
function situacaoExpedicaoNota(itens) {
	return itens.some((i) => (Number(i.qtde_expedida) || 0) < (Number(i.quantidade) || 0) - 0.0000001) ? 'P' : 'I';
}

/** Situação da expedição da nota depois de voltar a aguardar: nada expedido = não expedida. */
function situacaoExpedicaoEstorno(itens) {
	const expedido = itens.filter((i) => (Number(i.qtde_expedida) || 0) < (Number(i.quantidade) || 0)).reduce((s, i) => s + (Number(i.qtde_expedida) || 0), 0);
	return expedido > 0.0000001 ? 'P' : 'N';
}

/**
 * Pedido de entrega vindo da tela (ExpedicoesPendentes do desktop): data da entrega das notas pendentes escolhidas e
 * a confirmação de tirar da expedição as que continuarem sem entrega. Lança 422 sem data para as notas escolhidas.
 */
function pedidoEntrega(d = {}, hoje = b.agora().data) {
	const notas = [...new Set((Array.isArray(d.entregar_notas) ? d.entregar_notas : []).map(inteiro).filter((n) => n > 0))];
	const dataEntrega = data(d.data_entrega);
	if (notas.length && !dataEntrega) throw erro(422, 'Informe a data da entrega das notas marcadas como entregues.');
	if (dataEntrega && dataEntrega > hoje) throw erro(422, 'A data da entrega não pode ser depois de hoje.');
	return { notas, dataEntrega, retirarPendentes: sim(d.retirar_pendentes) };
}

module.exports = {
	MAX_NOTAS, MAX_DIAS_BUSCA, erro, inteiro, texto, data, sim, permite, exigir, normalizar, filtrosNotas, filtrosRelatorio,
	situacaoExpedicaoNota, situacaoExpedicaoEstorno, pedidoEntrega,
};
