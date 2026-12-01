const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Mapas de carga (SAX desktop: VENDAS/MapaCarga.pas, CadMapaCarga.pas e RelMapaCarga.pas, permissão 356). Funções
 * puras: conferência dos dados do mapa, dos filtros da busca de pedidos, do relatório e da impressão, e o que cada
 * situação permite. Quem lê e grava é consulta.js / gravacao.js.
 *
 * O mapa fica em principal.mapa_carga (responsável, vendedor, transportadora, veículo, características de peso e
 * volume, observação e situação A = aguardando entrega / E = entregue). Os pedidos ficam em pedido_mapa_carga, com a
 * sequência de entrega.
 */

const TAMANHOS = { OBSERVACAO: 500 };
const MAX_PEDIDOS = 5000;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(texto(v)) ? texto(v) : '');
const sim = (v) => v === true || v === 'S' || v === '1' || v === 1;

/** Situação do mapa permite a ação? (tabelas.ACOES) */
const permite = (acao, situacao) => (t.ACOES[acao] || []).includes(situacao);

/** Lança 409 quando a situação do mapa não permite a ação, com o texto do desktop. */
function exigir(acao, mapa) {
	if (permite(acao, mapa.SITUACAO)) return;
	const mensagens = {
		alterar: 'Não é possível alterar um mapa de carga já entregue.',
		entregar: 'Este mapa de carga já foi entregue.',
		aguardar: 'Este mapa de carga já está aguardando entrega.',
		excluir: 'Não é possível excluir um mapa de carga que não esteja aguardando entrega.',
	};
	throw erro(409, mensagens[acao] || 'Ação não permitida nesta situação do mapa de carga.');
}

/**
 * Dados do mapa conferidos e normalizados a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * pedidos: na ordem de entrega (a posição na lista vira a sequência). Devolve { colunas, pedidos }.
 */
function normalizar(d) {
	const p = [];
	const colunas = {
		RESPONSAVEL: inteiro(d.responsavel), VENDEDOR: inteiro(d.vendedor), TRANSPORTADORA: inteiro(d.transportadora), VEICULO: inteiro(d.veiculo),
		CARACTERISTICA_PESO: inteiro(d.caracteristica_peso), CARACTERISTICA_VOLUME: inteiro(d.caracteristica_volume), OBSERVACAO: texto(d.observacao),
	};
	if (!colunas.RESPONSAVEL) p.push('É necessário informar o responsável.');
	if (colunas.VEICULO && !colunas.TRANSPORTADORA) p.push('Informe a transportadora do veículo.');
	if (colunas.OBSERVACAO.length > TAMANHOS.OBSERVACAO) p.push(`A observação vai até ${TAMANHOS.OBSERVACAO} caracteres.`);
	const pedidos = [...new Set((Array.isArray(d.pedidos) ? d.pedidos : []).map(inteiro).filter((n) => n > 0))];
	if (!pedidos.length) p.push('É necessário selecionar ao menos 1 (um) pedido.');
	if (pedidos.length > MAX_PEDIDOS) p.push(`O mapa de carga vai até ${MAX_PEDIDOS.toLocaleString('pt-BR')} pedidos.`);
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, pedidos };
}

const primeiroDoMes = (hoje) => `${hoje.slice(0, 8)}01`;

/**
 * Filtros da busca de pedidos para o mapa (ExibirDados do TCad_MapaCarga), conferidos. Datas em AAAA-MM-DD; sem
 * período, do primeiro dia do mês até hoje, como o desktop. Lança 422 com o período invertido.
 */
function filtrosPedidos(q = {}, hoje = b.agora().data) {
	const f = {
		cadastro_de: data(q.cadastro_de) || primeiroDoMes(hoje), cadastro_ate: data(q.cadastro_ate) || hoje,
		filial: inteiro(q.filial), regiao: inteiro(q.regiao), subregiao: inteiro(q.subregiao), transportadora: inteiro(q.transportadora),
		vendedor: inteiro(q.vendedor), caracteristica_peso: inteiro(q.caracteristica_peso), caracteristica_volume: inteiro(q.caracteristica_volume),
		texto: texto(q.texto).slice(0, 100), mapa: inteiro(q.mapa),
	};
	if (f.cadastro_de > f.cadastro_ate) throw erro(422, 'O período de cadastro está invertido: a data inicial é depois da final.');
	return f;
}

/** Filtros do relatório de mapas de carga (TRel_MapaCarga), conferidos. */
function filtrosRelatorio(q = {}) {
	const f = {
		filial: inteiro(q.filial), de: data(q.de), ate: data(q.ate), situacao: t.SITUACOES[texto(q.situacao).toUpperCase()] ? texto(q.situacao).toUpperCase() : '',
		responsavel: inteiro(q.responsavel), transportadora: inteiro(q.transportadora), regiao: inteiro(q.regiao), subregiao: inteiro(q.subregiao),
		agrupar: t.AGRUPAMENTOS_RELATORIO[q.agrupar] ? q.agrupar : 'pedido',
	};
	if (f.de && f.ate && f.de > f.ate) throw erro(422, 'O período está invertido: a data inicial é depois da final.');
	return f;
}

/** Opções da impressão do mapa (TFrmOpcoesImpressaoExpedicao no Detalhado). */
function opcoesImpressao(q = {}) {
	const modelo = t.MODELOS_IMPRESSAO[q.modelo] ? q.modelo : 'detalhado';
	const detalhado = modelo === 'detalhado';
	return {
		modelo, endereco_cliente: detalhado && sim(q.endereco_cliente), endereco_transportadora: detalhado && sim(q.endereco_transportadora),
		ordenar_sequencia: detalhado && sim(q.ordenar_sequencia),
	};
}

module.exports = { TAMANHOS, MAX_PEDIDOS, erro, inteiro, texto, permite, exigir, normalizar, filtrosPedidos, filtrosRelatorio, opcoesImpressao };
