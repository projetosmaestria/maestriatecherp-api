const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Financeiro > Recebimentos > Remessas de cobrança (listagem das remessas CNAB 240
 * da cobrança registrada, controllers/financeiro/cobranca_remessas.js). A listagem é SQL direto sobre
 * financeiro.cobranca_remessa (apelido "r"), com o convênio ("c"), o tipo de recebimento ("t") e a conta movimento
 * ("m"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const ITENS = (cond) => `(SELECT COUNT(*) FROM ${FIN()}.cobranca_remessa_item i WHERE i.REMESSA_ID = r.ID AND ${cond})`;
// Boletos de entrada da remessa pela situação atual (o retorno do banco confirma, rejeita ou liquida)
const BOLETOS = (cond) => `(SELECT COUNT(*) FROM ${FIN()}.cobranca_titulo x WHERE x.REMESSA_ID = r.ID AND ${cond})`;

const SITUACOES = [
	{ valor: 'GERADA', texto: 'Gerada (arquivo ainda não baixado)' },
	{ valor: 'BAIXADA', texto: 'Arquivo baixado' },
	{ valor: 'DESCARTADA', texto: 'Descartada' },
];
const BANCOS = [{ valor: '104', texto: '104 - Caixa' }, { valor: '756', texto: '756 - Sicoob' }];

function campos() {
	return {
		codigo: { rotulo: 'Código da remessa', grupo: 'Remessa', tipo: 'numero', sql: 'r.ID' },
		nsa: { rotulo: 'Número da remessa (NSA)', grupo: 'Remessa', tipo: 'numero', sql: 'r.NSA' },
		nome_arquivo: { rotulo: 'Nome do arquivo', grupo: 'Remessa', tipo: 'texto', sql: 'r.NOME_ARQUIVO' },
		situacao: { rotulo: 'Situação', grupo: 'Remessa', tipo: 'lista', valorTexto: true, sql: 'r.SITUACAO' },
		gerada_em: { rotulo: 'Data de geração', grupo: 'Remessa', tipo: 'data', sql: 'DATE(r.GERADA_EM)' },
		baixada_em: { rotulo: 'Data em que o arquivo foi baixado', grupo: 'Remessa', tipo: 'data', sql: 'DATE(r.BAIXADA_EM)' },
		descartada_em: { rotulo: 'Data do descarte', grupo: 'Remessa', tipo: 'data', sql: 'DATE(r.DESCARTADA_EM)' },
		titulos: { rotulo: 'Quantidade de títulos', grupo: 'Remessa', tipo: 'numero', sql: 'r.QTD_TITULOS' },
		valor: { rotulo: 'Valor das entradas', grupo: 'Remessa', tipo: 'numero', unidade: 'R$', sql: 'r.VALOR_TOTAL' },
		observacao: { rotulo: 'Motivo do descarte', grupo: 'Remessa', tipo: 'texto', sql: 'r.OBSERVACAO' },
		entradas: { rotulo: 'Entradas (boletos novos)', grupo: 'Movimentos', tipo: 'numero', sql: ITENS("i.MOVIMENTO = 'ENTRADA'") },
		alteracoes: { rotulo: 'Alterações (vencimento ou valor)', grupo: 'Movimentos', tipo: 'numero', sql: ITENS("i.MOVIMENTO IN ('VENCIMENTO','VALOR')") },
		baixas: { rotulo: 'Pedidos de baixa', grupo: 'Movimentos', tipo: 'numero', sql: ITENS("i.MOVIMENTO = 'BAIXA'") },
		aguardando: { rotulo: 'Boletos aguardando confirmação do banco', grupo: 'Retorno', tipo: 'numero', sql: BOLETOS("x.SITUACAO = 'ENVIADO'") },
		rejeitados: { rotulo: 'Boletos rejeitados pelo banco', grupo: 'Retorno', tipo: 'numero', sql: BOLETOS("x.SITUACAO = 'REJEITADO'") },
		tipo_nome: { rotulo: 'Tipo de recebimento', grupo: 'Convênio', tipo: 'texto', sql: 't.NOME' },
		banco: { rotulo: 'Banco', grupo: 'Convênio', tipo: 'lista', valorTexto: true, sql: 'c.BANCO' },
		conta: { rotulo: 'Conta movimento', grupo: 'Convênio', tipo: 'texto', sql: 'm.NOME' },
		titulo: {
			rotulo: 'Título a receber (código)', grupo: 'Títulos', tipo: 'numero',
			sql: `(SELECT MIN(i.CONTA_RECEBER_ID) FROM ${FIN()}.cobranca_remessa_item i WHERE i.REMESSA_ID = r.ID)`,
			ajuda: 'Compara com o menor código de título da remessa; para achar a remessa de qualquer título, use a busca da tela.',
		},
		nosso_numero: {
			rotulo: 'Nosso número', grupo: 'Títulos', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(i.NOSSO_NUMERO_TEXTO SEPARATOR ' | ') FROM ${FIN()}.cobranca_remessa_item i WHERE i.REMESSA_ID = r.ID)`,
		},
	};
}

function colunas() {
	return {
		gerada_em: { rotulo: 'Gerada em', grupo: 'Remessa', tipo: 'data_hora', padrao: true, fixa: true, dado: 'gerada_em', ordem: 'gerada_em' },
		nome_arquivo: { rotulo: 'Remessa', grupo: 'Remessa', tipo: 'arquivo', padrao: true, fixa: true, dado: 'nome_arquivo', ordem: 'nsa' },
		tipo_nome: { rotulo: 'Tipo de recebimento', grupo: 'Convênio', tipo: 'tipo_banco', padrao: true, dado: 'tipo_nome', ordem: 'tipo_nome' },
		titulos: { rotulo: 'Títulos', grupo: 'Remessa', tipo: 'numero', padrao: true, dado: 'titulos', ordem: 'titulos' },
		valor: { rotulo: 'Valor', grupo: 'Remessa', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		movimentos: { rotulo: 'Movimentos', grupo: 'Movimentos', tipo: 'movimentos', padrao: true, dado: 'entradas' },
		retorno: { rotulo: 'Retorno do banco', grupo: 'Retorno', tipo: 'retorno', padrao: true, dado: 'aguardando' },
		situacao: { rotulo: 'Situação', grupo: 'Remessa', tipo: 'situacao_remessa', padrao: true, fixa: true, dado: 'situacao_nome', ordem: 'situacao' },
		baixada_em: { rotulo: 'Arquivo baixado em', grupo: 'Remessa', tipo: 'data_hora', padrao: true, dado: 'baixada_em', ordem: 'baixada_em' },
		gerada_por: { rotulo: 'Gerada por', grupo: 'Remessa', tipo: 'texto', dado: 'gerada_por_nome' },
		baixada_por: { rotulo: 'Arquivo baixado por', grupo: 'Remessa', tipo: 'texto', dado: 'baixada_por_nome' },
		descartada_em: { rotulo: 'Descartada em', grupo: 'Remessa', tipo: 'data_hora', dado: 'descartada_em' },
		descartada_por: { rotulo: 'Descartada por', grupo: 'Remessa', tipo: 'texto', dado: 'descartada_por_nome' },
		observacao: { rotulo: 'Motivo do descarte', grupo: 'Remessa', tipo: 'texto', dado: 'observacao' },
		nsa: { rotulo: 'Nº da remessa (NSA)', grupo: 'Remessa', tipo: 'numero', dado: 'nsa' },
		registros: { rotulo: 'Linhas do arquivo', grupo: 'Remessa', tipo: 'numero', dado: 'registros' },
		banco_nome: { rotulo: 'Banco', grupo: 'Convênio', tipo: 'texto', dado: 'banco_nome' },
		conta_nome: { rotulo: 'Conta movimento', grupo: 'Convênio', tipo: 'texto', dado: 'conta_nome' },
		rejeitados: { rotulo: 'Rejeitados pelo banco', grupo: 'Retorno', tipo: 'numero', dado: 'rejeitados' },
	};
}

const ATALHOS = [
	{ nome: 'Arquivo ainda não baixado', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['GERADA'] }] } },
	{ nome: 'Com boletos rejeitados pelo banco', definicao: { op: 'E', itens: [{ campo: 'rejeitados', operador: 'maior', valor: 0 }] } },
	{ nome: 'Aguardando a confirmação do banco', definicao: { op: 'E', itens: [{ campo: 'aguardando', operador: 'maior', valor: 0 }, { campo: 'situacao', operador: 'em', valor: ['BAIXADA'] }] } },
	{ nome: 'Geradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'gerada_em', operador: 'ultimos_dias', valor: 30 }] } },
];

async function permitido() {
	return () => true;
}

/** GET /cobranca_remessas/filtros */
async function catalogo(req, res) {
	try {
		const opcoes = { situacao: SITUACOES, banco: BANCOS };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das remessas de cobrança:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SITUACOES };
