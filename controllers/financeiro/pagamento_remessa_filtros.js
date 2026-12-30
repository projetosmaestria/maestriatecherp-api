const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Financeiro > Pagamentos > Pagamentos por remessa (listagem das remessas,
 * controllers/financeiro/pagamento_remessa.js). A listagem é SQL direto sobre financeiro.pagamento_remessa (apelido
 * "r"), com o convênio ("c") e a conta movimento ("m"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const ITENS = (cond) => `(SELECT COUNT(*) FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID AND ${cond})`;

const SITUACOES = [
	{ valor: 'G', texto: 'Aguardando liberação' }, { valor: 'L', texto: 'Liberada para envio' }, { valor: 'E', texto: 'Enviada ao banco' },
	{ valor: 'R', texto: 'Com retorno' }, { valor: 'D', texto: 'Descartada' },
];
const CANAIS = [{ valor: 'ARQUIVO', texto: 'Arquivo' }, { valor: 'API', texto: 'API do banco' }];
const SQL_CANAL = "IF(r.NOME_ARQUIVO LIKE 'API-%', 'API', 'ARQUIVO')";
const TIPOS = [{ valor: 'I', texto: 'Pagamentos' }, { valor: 'C', texto: 'Cancelamento' }];

function campos() {
	return {
		codigo: { rotulo: 'Código da remessa', grupo: 'Remessa', tipo: 'numero', sql: 'r.ID' },
		nsa: { rotulo: 'Número do arquivo (NSA)', grupo: 'Remessa', tipo: 'numero', sql: 'GREATEST(r.NSA, 0)' },
		nome_arquivo: { rotulo: 'Nome do arquivo', grupo: 'Remessa', tipo: 'texto', sql: 'r.NOME_ARQUIVO' },
		tipo: { rotulo: 'Tipo (pagamentos ou cancelamento)', grupo: 'Remessa', tipo: 'lista', valorTexto: true, sql: 'r.TIPO' },
		situacao: { rotulo: 'Situação', grupo: 'Remessa', tipo: 'lista', valorTexto: true, sql: 'r.SITUACAO' },
		canal: { rotulo: 'Canal (arquivo ou API do banco)', grupo: 'Remessa', tipo: 'lista', valorTexto: true, sql: SQL_CANAL },
		gerada_em: { rotulo: 'Data de geração', grupo: 'Remessa', tipo: 'data', sql: 'DATE(r.GERADA_EM)' },
		enviada_em: { rotulo: 'Data de envio', grupo: 'Remessa', tipo: 'data', sql: 'DATE(r.ENVIADA_EM)' },
		automatica: { rotulo: 'Gerada pela rotina automática', grupo: 'Remessa', tipo: 'sn', sql: "IF(r.GERADA_POR = 0, 'S', 'N')" },
		qtd: { rotulo: 'Quantidade de pagamentos', grupo: 'Remessa', tipo: 'numero', sql: 'r.QTD' },
		valor: { rotulo: 'Valor total', grupo: 'Remessa', tipo: 'numero', unidade: 'R$', sql: 'r.VALOR' },
		recusados: { rotulo: 'Pagamentos recusados pelo banco', grupo: 'Retorno', tipo: 'numero', sql: ITENS("i.SITUACAO = 'ER'") },
		pagos: { rotulo: 'Pagamentos pagos', grupo: 'Retorno', tipo: 'numero', sql: ITENS("i.SITUACAO = 'PG'") },
		sem_retorno: { rotulo: 'Pagamentos sem retorno do banco', grupo: 'Retorno', tipo: 'numero', sql: ITENS("i.SITUACAO = 'EN'") },
		conta: { rotulo: 'Conta do convênio', grupo: 'Convênio', tipo: 'texto', sql: 'm.NOME' },
		convenio: { rotulo: 'Código do convênio', grupo: 'Convênio', tipo: 'texto', sql: 'c.CONVENIO' },
		titulo: { rotulo: 'Título a pagar (código)', grupo: 'Pagamentos', tipo: 'numero', sql: `(SELECT MIN(i.PAGAR_ID) FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID)`, ajuda: 'Use "igual a" para achar a remessa de um título (compara com o menor código da remessa; para buscar qualquer título, use a busca da tela).' },
		favorecido: { rotulo: 'Favorecido', grupo: 'Pagamentos', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(i.FAVORECIDO SEPARATOR ' | ') FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID)` },
	};
}

function colunas() {
	return {
		gerada_em: { rotulo: 'Gerada em', grupo: 'Remessa', tipo: 'data_hora', padrao: true, fixa: true, dado: 'gerada_em', ordem: 'gerada_em' },
		nome_arquivo: { rotulo: 'Arquivo', grupo: 'Remessa', tipo: 'arquivo', padrao: true, dado: 'nome_arquivo', ordem: 'nsa' },
		conta_nome: { rotulo: 'Conta', grupo: 'Convênio', tipo: 'texto', padrao: true, dado: 'conta_nome', ordem: 'conta_nome' },
		tipo: { rotulo: 'Tipo', grupo: 'Remessa', tipo: 'tipo_remessa', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		qtd: { rotulo: 'Pagamentos', grupo: 'Remessa', tipo: 'numero', padrao: true, dado: 'qtd', ordem: 'qtd' },
		valor: { rotulo: 'Valor', grupo: 'Remessa', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		retorno: { rotulo: 'Retorno do banco', grupo: 'Retorno', tipo: 'retorno', padrao: true, dado: 'pagos' },
		situacao: { rotulo: 'Situação', grupo: 'Remessa', tipo: 'situacao_remessa', padrao: true, fixa: true, dado: 'situacao_nome', ordem: 'situacao' },
		canal: { rotulo: 'Canal', grupo: 'Remessa', tipo: 'texto', sql: "IF(r.NOME_ARQUIVO LIKE 'API-%', 'API do banco', 'Arquivo')" },
		gerada_por: { rotulo: 'Gerada por', grupo: 'Remessa', tipo: 'texto', dado: 'gerada_por_nome' },
		liberada_em: { rotulo: 'Liberada em', grupo: 'Remessa', tipo: 'data_hora', dado: 'liberada_em' },
		liberada_por: { rotulo: 'Liberada por', grupo: 'Remessa', tipo: 'texto', dado: 'liberada_por_nome' },
		enviada_em: { rotulo: 'Enviada em', grupo: 'Remessa', tipo: 'data_hora', dado: 'enviada_em' },
		nsa: { rotulo: 'Nº do arquivo (NSA)', grupo: 'Remessa', tipo: 'numero', dado: 'nsa' },
		convenio: { rotulo: 'Convênio', grupo: 'Convênio', tipo: 'texto', dado: 'convenio' },
		observacao: { rotulo: 'Observação', grupo: 'Remessa', tipo: 'texto', dado: 'observacao' },
		sem_retorno: { rotulo: 'Sem retorno', grupo: 'Retorno', tipo: 'numero', sql: ITENS("i.SITUACAO = 'EN'") },
	};
}

const ATALHOS = [
	{ nome: 'Aguardando liberação', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['G'] }] } },
	{ nome: 'Com pagamentos recusados', definicao: { op: 'E', itens: [{ campo: 'recusados', operador: 'maior', valor: 0 }] } },
	{ nome: 'Enviadas sem retorno', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Geradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'gerada_em', operador: 'ultimos_dias', valor: 30 }] } },
];

async function permitido() {
	return () => true;
}

/** GET /pagamento_remessa/filtros */
async function catalogo(req, res) {
	try {
		const opcoes = { situacao: SITUACOES, tipo: TIPOS, canal: CANAIS };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das remessas de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SITUACOES, TIPOS };
