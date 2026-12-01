const t = require('./tabelas');

/*
 * Filtro avançado e colunas da grid dos lotes de pedidos de venda. A listagem é SQL direto sobre principal.lotes_ped
 * (apelido "l", com o entregador em "f", o motorista em "m" e o responsável em "r"). Mantenha CAMPOS e COLUNAS
 * alinhados.
 */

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
	};
}

const opcoesFiltro = () => ({ situacao: opcoes(t.SITUACOES) });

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

module.exports = { campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
