const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Filtro avançado e colunas da grid dos lotes de pedidos de venda. A listagem é SQL direto sobre principal.lotes_ped
 * (apelido "l", com o entregador em "f", o motorista em "m" e o responsável em "r"). Mantenha CAMPOS e COLUNAS
 * alinhados. Os itens com `regiao: true` dependem das tabelas de região do banco público (estrutura().regioes): a
 * região de cada pedido é a da sub-região do cliente (consulta.SUBREGIAO_CLIENTE).
 */

// consulta.js também usa este catálogo: carregado na hora para não criar um require circular
const consulta = () => require('./consulta');
/** Pedido do lote cuja sub-região (ou a região dela) está na lista. */
const temPedido = (expr) => `EXISTS (SELECT 1 FROM ${b.PRI()}.cad_orca Oreg WHERE Oreg.LOTE_PED = l.CODIGO AND ${expr})`;

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const DATA = (c) => `IF(${c} > '1900-01-01', DATE(${c}), NULL)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Lote', tipo: 'numero', sql: 'l.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Lote', tipo: 'texto', sql: 'l.DESCRICAO' },
		situacao: { rotulo: 'Situação', grupo: 'Lote', tipo: 'lista', valorTexto: true, sql: 'l.SITUACAO' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Lote', tipo: 'data', sql: DATA('l.CADASTRO') },
		fechamento: { rotulo: 'Fechamento', grupo: 'Lote', tipo: 'data', sql: DATA('l.FECHAMENTO') },
		entregador: { rotulo: 'Entregador', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT(l.ENTREGADOR, ' ', COALESCE(f.RAZAO_SOCIAL, ''), ' ', COALESCE(f.NOME_FANTASIA, ''))" },
		motorista: { rotulo: 'Motorista', grupo: 'Entrega', tipo: 'texto', sql: "COALESCE(m.NOME, '')" },
		responsavel: { rotulo: 'Responsável', grupo: 'Entrega', tipo: 'texto', sql: "COALESCE(r.NOME, '')" },
		placa: { rotulo: 'Placa do veículo', grupo: 'Entrega', tipo: 'texto', sql: 'l.PLACA_VEIC' },
		veiculo: { rotulo: 'Veículo (tipo, marca, modelo)', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT_WS(' ', l.TIPO_VEIC, l.MARCA_VEIC, l.MODELO_VEIC)" },
		get regiao() {
			return {
				rotulo: 'Região dos pedidos', grupo: 'Região', tipo: 'lista', regiao: true, sql: 'l.CODIGO',
				ajuda: 'Lotes com ao menos um pedido de cliente da região (pela sub-região do cliente).',
				emLista: (v) => temPedido(`${consulta().REGIAO_CLIENTE('Oreg')} IN (${v})`),
				semValor: `(NOT ${temPedido(`${consulta().SUBREGIAO_CLIENTE('Oreg')} IS NOT NULL`)})`,
			};
		},
		get subregiao() {
			return {
				rotulo: 'Sub-região dos pedidos', grupo: 'Região', tipo: 'lista', regiao: true, sql: 'l.CODIGO',
				ajuda: 'Lotes com ao menos um pedido de cliente da sub-região.',
				emLista: (v) => temPedido(`${consulta().SUBREGIAO_CLIENTE('Oreg')} IN (${v})`),
				semValor: `(NOT ${temPedido(`${consulta().SUBREGIAO_CLIENTE('Oreg')} IS NOT NULL`)})`,
			};
		},
		filtro_regiao: {
			rotulo: 'Formado com a região', grupo: 'Região', tipo: 'lista', regiao: true,
			ajuda: 'Região escolhida no filtro ao formar o lote (também quando só uma sub-região dela foi escolhida).',
			sql: `IF(l.FILTRO_SUBREGIAO > 0, (SELECT sr.REGIAO FROM ${b.PUB()}.subregioes sr WHERE sr.CODIGO = l.FILTRO_SUBREGIAO), NULLIF(l.FILTRO_REGIAO, 0))`,
		},
	};
}

/** O item vale neste banco? (os de região só com as tabelas de região) */
const disponivel = (item, e = {}) => !item || !item.regiao || !!e.regioes;

/** Para filtro_salvo e grid_preferencia: só os itens disponíveis no banco da empresa. */
async function permitido() {
	const e = await consulta().estrutura().catch(() => ({}));
	return (chave, item) => disponivel(item, e);
}

/** Opções das listas do filtro avançado (as regiões e sub-regiões cadastradas, em ordem alfabética). */
async function opcoesFiltro() {
	const mapa = await consulta().mapaRegioes().catch(() => ({ regioes: new Map(), subregioes: new Map() }));
	const porNome = (x, y) => x.texto.localeCompare(y.texto, 'pt-BR');
	const regioes = [...mapa.regioes].map(([valor, nome]) => ({ valor: String(valor), texto: `${nome} (${valor})` })).sort(porNome);
	const subregioes = [...mapa.subregioes].map(([valor, s]) => ({
		valor: String(valor), texto: `${s.nome} (${valor})${s.regiao ? ` · ${mapa.regioes.get(s.regiao) || s.regiao}` : ''}`,
	})).sort(porNome);
	return { situacao: opcoes(t.SITUACOES), regiao: regioes, subregiao: subregioes, filtro_regiao: regioes };
}

/* Colunas da grid: as do desktop (código, descrição, situação, cadastro, entregador, veículo e total) mais o fechamento. */
function colunas() {
	return {
		codigo: { rotulo: 'Lote', grupo: 'Lote', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Lote', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		situacao: { rotulo: 'Situação', grupo: 'Lote', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Lote', tipo: 'data', padrao: true, dado: 'cadastro', ordem: 'cadastro' },
		entregador: { rotulo: 'Entregador', grupo: 'Entrega', tipo: 'texto', padrao: true, dado: 'texto_entregador', ordem: 'entregador' },
		veiculo: { rotulo: 'Veículo', grupo: 'Entrega', tipo: 'texto', padrao: true, dado: 'texto_veiculo' },
		pedidos: { rotulo: 'Pedidos', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'qtd_pedidos' },
		total: { rotulo: 'Total (R$)', grupo: 'Totais', tipo: 'moeda', padrao: true, dado: 'total' },
		peso: { rotulo: 'Peso líquido (kg)', grupo: 'Totais', tipo: 'numero', dado: 'peso' },
		fechamento: { rotulo: 'Fechamento', grupo: 'Lote', tipo: 'data', dado: 'fechamento', ordem: 'fechamento' },
		motorista: { rotulo: 'Motorista', grupo: 'Entrega', tipo: 'texto', dado: 'texto_motorista' },
		responsavel: { rotulo: 'Responsável', grupo: 'Entrega', tipo: 'texto', dado: 'texto_responsavel' },
		regioes: { rotulo: 'Regiões', grupo: 'Região', tipo: 'texto', regiao: true, dado: 'texto_regioes' },
		subregioes: { rotulo: 'Sub-regiões', grupo: 'Região', tipo: 'texto', regiao: true, dado: 'texto_subregioes' },
		filtro_regiao: { rotulo: 'Formado com (região)', grupo: 'Região', tipo: 'texto', regiao: true, dado: 'texto_filtro_regiao' },
	};
}

const ORDENACOES = () => ({
	codigo: ['l.CODIGO'], descricao: ['l.DESCRICAO'], situacao: ["FIELD(l.SITUACAO, 'ABERTO', 'CONFIRMADO', 'EM_SEPARACAO', 'SEPARADO', 'FECHADO')"],
	cadastro: ['l.CADASTRO'], fechamento: ['l.FECHAMENTO'], entregador: ['f.RAZAO_SOCIAL'],
});

const ATALHOS = [
	{ nome: 'Lotes em andamento (não fechados)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['ABERTO', 'CONFIRMADO', 'EM_SEPARACAO', 'SEPARADO'] }] } },
	{ nome: 'Fechados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['FECHADO'] }] } },
];

module.exports = { campos, opcoesFiltro, colunas, disponivel, permitido, ORDENACOES, ATALHOS };
