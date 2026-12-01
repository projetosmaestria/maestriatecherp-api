const t = require('./tabelas');

/*
 * Filtro avançado e colunas da grid dos mapas de carga. A listagem é SQL direto sobre principal.mapa_carga (apelido
 * "m", com o responsável em "r", a transportadora em "f", o veículo em "v" e o vendedor em "vd"). Mantenha CAMPOS e
 * COLUNAS alinhados.
 */

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const DATA = (c) => `IF(${c} > '1900-01-01', DATE(${c}), NULL)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Mapa', tipo: 'numero', sql: 'm.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Mapa', tipo: 'lista', valorTexto: true, sql: 'm.SITUACAO' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Mapa', tipo: 'data', sql: DATA('m.DATA_HORA_CADASTRO') },
		observacao: { rotulo: 'Observação', grupo: 'Mapa', tipo: 'texto', sql: "COALESCE(m.OBSERVACAO, '')" },
		responsavel: { rotulo: 'Responsável', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT(m.RESPONSAVEL, ' ', COALESCE(r.NOME, ''), ' ', COALESCE(r.APELIDO, ''))" },
		transportadora: { rotulo: 'Transportadora', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT(m.TRANSPORTADORA, ' ', COALESCE(f.RAZAO_SOCIAL, ''), ' ', COALESCE(f.NOME_FANTASIA, ''))" },
		placa: { rotulo: 'Placa do veículo', grupo: 'Entrega', tipo: 'texto', sql: "COALESCE(v.PLACA, '')" },
		vendedor: { rotulo: 'Vendedor', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT(m.VENDEDOR, ' ', COALESCE(vd.NOME, ''))" },
	};
}

const opcoesFiltro = () => ({ situacao: opcoes(t.SITUACOES) });

/* Colunas da grid: as do desktop (código, cadastro, responsável, transportadora, veículo e total) mais pedidos, peso e situação. */
function colunas() {
	return {
		codigo: { rotulo: 'Mapa', grupo: 'Mapa', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Mapa', tipo: 'data', padrao: true, dado: 'cadastro', ordem: 'cadastro' },
		responsavel: { rotulo: 'Responsável', grupo: 'Entrega', tipo: 'regra', padrao: true, fixa: true, dado: 'texto_responsavel', ordem: 'responsavel' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Entrega', tipo: 'texto', padrao: true, dado: 'texto_transportadora', ordem: 'transportadora' },
		veiculo: { rotulo: 'Veículo', grupo: 'Entrega', tipo: 'texto', padrao: true, dado: 'placa', ordem: 'placa' },
		situacao: { rotulo: 'Situação', grupo: 'Mapa', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		pedidos: { rotulo: 'Pedidos', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'qtd_pedidos' },
		total: { rotulo: 'Total (R$)', grupo: 'Totais', tipo: 'moeda', padrao: true, dado: 'total' },
		peso: { rotulo: 'Peso líquido (kg)', grupo: 'Totais', tipo: 'numero', dado: 'peso' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Entrega', tipo: 'texto', dado: 'texto_vendedor' },
		observacao: { rotulo: 'Observação', grupo: 'Mapa', tipo: 'texto', dado: 'observacao' },
	};
}

const ORDENACOES = () => ({
	codigo: ['m.CODIGO'], cadastro: ['m.DATA_HORA_CADASTRO'], responsavel: ['r.NOME'], transportadora: ['f.RAZAO_SOCIAL'], placa: ['v.PLACA'], situacao: ['m.SITUACAO'],
});

const ATALHOS = [
	{ nome: 'Aguardando entrega', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Entregues, cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }, { campo: 'cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

module.exports = { campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
