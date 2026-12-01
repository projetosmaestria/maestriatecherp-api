const t = require('./tabelas');

/*
 * Filtro avançado e colunas da grid das expedições. A listagem é SQL direto sobre principal.expedicoes (apelido "e",
 * com o responsável em "r", a transportadora em "f", o veículo em "v" e o vendedor em "vd"). Mantenha CAMPOS e COLUNAS
 * alinhados. Cliente, pedido e número das notas ficam na busca rápida (condicoes de consulta.js): como campo do filtro
 * avançado viravam uma subconsulta por linha, lenta demais nos bancos grandes.
 */

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const DATA = (c) => `IF(${c} > '1900-01-01', DATE(${c}), NULL)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Expedição', tipo: 'numero', sql: 'e.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Expedição', tipo: 'lista', valorTexto: true, sql: 'e.SITUACAO' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Expedição', tipo: 'data', sql: DATA('e.DATA_HORA_CADASTRO') },
		responsavel: { rotulo: 'Responsável', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT(e.RESPONSAVEL, ' ', COALESCE(r.NOME, ''), ' ', COALESCE(r.APELIDO, ''))" },
		transportadora: { rotulo: 'Transportadora', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT(e.TRANSPORTADORA, ' ', COALESCE(f.RAZAO_SOCIAL, ''), ' ', COALESCE(f.NOME_FANTASIA, ''))" },
		placa: { rotulo: 'Placa do veículo', grupo: 'Entrega', tipo: 'texto', sql: "COALESCE(v.PLACA, '')" },
		vendedor: { rotulo: 'Vendedor', grupo: 'Entrega', tipo: 'texto', sql: "CONCAT(e.VENDEDOR, ' ', COALESCE(vd.NOME, ''))" },
	};
}

const opcoesFiltro = () => ({ situacao: opcoes(t.SITUACOES) });

/* Colunas da grid: as do desktop (código, cadastro, responsável, transportadora, veículo e total) mais notas, peso e situação. */
function colunas() {
	return {
		codigo: { rotulo: 'Expedição', grupo: 'Expedição', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Expedição', tipo: 'data', padrao: true, dado: 'cadastro', ordem: 'cadastro' },
		responsavel: { rotulo: 'Responsável', grupo: 'Entrega', tipo: 'regra', padrao: true, fixa: true, dado: 'texto_responsavel', ordem: 'responsavel' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Entrega', tipo: 'texto', padrao: true, dado: 'texto_transportadora', ordem: 'transportadora' },
		veiculo: { rotulo: 'Veículo', grupo: 'Entrega', tipo: 'texto', padrao: true, dado: 'placa', ordem: 'placa' },
		situacao: { rotulo: 'Situação', grupo: 'Expedição', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		notas: { rotulo: 'Notas', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'qtd_notas' },
		total: { rotulo: 'Total (R$)', grupo: 'Totais', tipo: 'moeda', padrao: true, dado: 'total' },
		peso: { rotulo: 'Peso líquido (kg)', grupo: 'Totais', tipo: 'numero', dado: 'peso' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Entrega', tipo: 'texto', dado: 'texto_vendedor' },
	};
}

const ORDENACOES = () => ({
	codigo: ['e.CODIGO'], cadastro: ['e.DATA_HORA_CADASTRO'], responsavel: ['r.NOME'], transportadora: ['f.RAZAO_SOCIAL'], placa: ['v.PLACA'], situacao: ['e.SITUACAO'],
});

const ATALHOS = [
	{ nome: 'Aguardando entrega', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Entregues, cadastradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }, { campo: 'cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

module.exports = { campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
