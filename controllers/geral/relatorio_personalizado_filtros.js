const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const fontes = require('../../services/relatorios/fontes');

/*
 * Filtro avançado e colunas da listagem Meus relatórios (controllers/geral/relatorio_personalizado.js), apelido "r" sobre
 * principal.relatorio_personalizado. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no relatório.
 */

const P = () => bancoEmpresa.prefixo();
const EXEC = () => `${P()}_principal.relatorio_personalizado_execucao`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const nomeDono = () => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = r.USUARIO_ID)`;
const ultima = () => `(SELECT MAX(x.INICIO) FROM ${EXEC()} x WHERE x.RELATORIO_ID = r.ID)`;
const agendado = () => `IF(EXISTS(SELECT 1 FROM ${P()}_principal.relatorio_personalizado_agendamento g WHERE g.RELATORIO_ID = r.ID AND g.ATIVO = 'S'), 'S', 'N')`;
const vezes = () => `(SELECT COUNT(*) FROM ${EXEC()} x WHERE x.RELATORIO_ID = r.ID)`;

function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Relatório', tipo: 'texto', sql: 'r.NOME' },
		descricao: { rotulo: 'Descrição', grupo: 'Relatório', tipo: 'texto', sql: 'r.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Relatório', tipo: 'numero', sql: 'r.ID' },
		fonte: { rotulo: 'Assunto', grupo: 'Relatório', tipo: 'lista', valorTexto: true, sql: 'r.FONTE' },
		dono: { rotulo: 'Criado por', grupo: 'Relatório', tipo: 'lista', sql: 'r.USUARIO_ID' },
		compartilhado: { rotulo: 'Compartilhado com todos', grupo: 'Situação', tipo: 'sn', sql: 'r.COMPARTILHADO' },
		ativo: { rotulo: 'Ativo', grupo: 'Situação', tipo: 'sn', sql: 'r.ATIVO' },
		agendado: { rotulo: 'Com envio agendado', grupo: 'Situação', tipo: 'sn', sql: agendado() },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Uso', tipo: 'data', sql: 'DATE(r.DATA_CADASTRO)' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Uso', tipo: 'data', sql: 'DATE(r.DATA_ALTERACAO)' },
		ultima_execucao: { rotulo: 'Último uso', grupo: 'Uso', tipo: 'data', sql: `DATE(${ultima()})`, ajuda: 'Nos últimos 90 dias.' },
		execucoes: { rotulo: 'Vezes usado', grupo: 'Uso', tipo: 'numero', sql: vezes(), ajuda: 'Nos últimos 90 dias.' },
	};
}

/** Colunas da grid. Tipos próprios da tela: relatorio (nome com a descrição e os selos), fonte e situacao. */
function colunas() {
	const data = (expr) => `DATE_FORMAT(${expr}, '%Y-%m-%d')`;
	return {
		nome: { rotulo: 'Relatório', grupo: 'Relatório', tipo: 'relatorio', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		fonte: { rotulo: 'Assunto', grupo: 'Relatório', tipo: 'fonte', padrao: true, dado: 'fonte_nome', ordem: 'fonte' },
		dono: { rotulo: 'Criado por', grupo: 'Relatório', tipo: 'texto', padrao: true, dado: 'usuario_nome', ordem: 'usuario_nome' },
		compartilhado: { rotulo: 'Para todos', grupo: 'Situação', tipo: 'sn', padrao: true, dado: 'compartilhado', ordem: 'compartilhado' },
		data_alteracao: { rotulo: 'Alterado em', grupo: 'Uso', tipo: 'data', padrao: true, dado: 'data_alteracao', ordem: 'data_alteracao' },
		ativo: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		agendado: { rotulo: 'Envio agendado', grupo: 'Situação', tipo: 'sn', sql: agendado() },
		codigo: { rotulo: 'Cód.', grupo: 'Relatório', tipo: 'codigo', dado: 'id', ordem: 'id' },
		data_cadastro: { rotulo: 'Cadastrado em', grupo: 'Uso', tipo: 'data', sql: data('r.DATA_CADASTRO') },
		ultima_execucao: { rotulo: 'Último uso', grupo: 'Uso', tipo: 'data', sql: data(ultima()) },
		execucoes: { rotulo: 'Vezes usado', grupo: 'Uso', tipo: 'contagem', sql: vezes() },
	};
}

const ATALHOS = [
	{ nome: 'Compartilhados com todos', definicao: { op: 'E', itens: [{ campo: 'compartilhado', operador: 'sim' }] } },
	{ nome: 'Usados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_execucao', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'execucoes', operador: 'igual', valor: 0 }] } },
];

async function permitido() {
	return () => true;
}

/** GET /relatorios_personalizados/filtros — os donos listados são só os dos relatórios que o usuário vê. */
async function catalogo(req, res) {
	try {
		const donos = await consultar(`SELECT DISTINCT r.USUARIO_ID valor, ${nomeDono()} texto FROM ${P()}_principal.relatorio_personalizado r
			WHERE r.USUARIO_ID = :usuario OR r.COMPARTILHADO = 'S' ORDER BY 2`, { usuario: Number(req.userId) || 0 });
		const opcoes = { fonte: fontes.todas().map((f) => ({ valor: f.chave, texto: f.nome })), dono: donos };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar os filtros de Meus relatórios:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, nomeDono };
