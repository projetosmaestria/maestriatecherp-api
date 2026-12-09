const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');

/*
 * Filtro avançado e colunas da grid de Projetos > Horas > Apontamentos (controllers/geral/projeto_apontamento.js).
 * SQL próprio sobre publico.projeto_apontamento (apelido "a"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 * Custo (custo/hora e custo das horas) só com 1046.04 - Ver custo: sem ela, some do catálogo e da grid.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PERMISSAO_CUSTO = '1046.04';

const SITUACOES = [{ valor: 'L', texto: 'Lançado' }, { valor: 'A', texto: 'Aprovado' }, { valor: 'R', texto: 'Rejeitado' }];
const ORIGENS = [{ valor: 'M', texto: 'Manual' }, { valor: 'C', texto: 'Cronômetro' }, { valor: 'S', texto: 'Semana' }, { valor: 'A', texto: 'Aplicativo' }];

const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = ${coluna})`;
const NOME = {
	projeto: () => `(SELECT TRIM(p.DESCRICAO) FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = a.PROJETO_ID)`,
	atividade: () => `(SELECT TRIM(x.DESCRICAO) FROM ${PUB()}.projeto_atividades x WHERE x.ID_ATIVIDADE = a.ATIVIDADE_ID)`,
	tarefa: () => `(SELECT TRIM(t.TITULO) FROM ${PUB()}.projeto_tarefa t WHERE t.ID = a.TAREFA_ID)`,
	colaborador: () => nomeColaborador('a.COLABORADOR_ID'),
	lancadoPor: () => nomeColaborador('a.USUARIO_ID'),
	aprovador: () => nomeColaborador('a.APROVADOR_ID'),
	gerente: () => `(SELECT p.LIG_ID_RESPONSAVEL FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = a.PROJETO_ID)`,
};
const HORAS = 'ROUND(a.MINUTOS / 60, 2)';
const CUSTO = 'ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2)';

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Lançamento', tipo: 'numero', sql: 'a.ID' },
		data: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', sql: 'a.DATA' },
		horas: { rotulo: 'Horas', grupo: 'Lançamento', tipo: 'numero', unidade: 'h', sql: HORAS },
		descricao: { rotulo: 'O que foi feito', grupo: 'Lançamento', tipo: 'texto', sql: 'a.DESCRICAO' },
		faturavel: { rotulo: 'Faturável', grupo: 'Lançamento', tipo: 'sn', sql: 'a.FATURAVEL' },
		com_horario: { rotulo: 'Com horário (início e fim)', grupo: 'Lançamento', tipo: 'sn', sql: "IF(a.INICIO IS NULL, 'N', 'S')" },
		origem: { rotulo: 'Origem', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'a.ORIGEM' },
		situacao: { rotulo: 'Situação', grupo: 'Aprovação', tipo: 'lista', valorTexto: true, sql: 'a.SITUACAO' },
		get aprovador() { return { rotulo: 'Aprovado ou rejeitado por', grupo: 'Aprovação', tipo: 'texto', sql: NOME.aprovador(), semValor: 'a.APROVADOR_ID IS NULL' }; },
		data_aprovacao: { rotulo: 'Data da aprovação', grupo: 'Aprovação', tipo: 'data', sql: 'DATE(a.DATA_APROVACAO)' },
		motivo_rejeicao: { rotulo: 'Motivo da rejeição', grupo: 'Aprovação', tipo: 'texto', sql: 'a.MOTIVO_REJEICAO' },
		get colaborador() { return { rotulo: 'Colaborador', grupo: 'Pessoas', tipo: 'texto', sql: NOME.colaborador() }; },
		colaborador_codigo: { rotulo: 'Colaborador (código)', grupo: 'Pessoas', tipo: 'numero', sql: 'a.COLABORADOR_ID' },
		get lancado_por() { return { rotulo: 'Lançado por', grupo: 'Pessoas', tipo: 'texto', sql: NOME.lancadoPor() }; },
		lancado_por_outro: { rotulo: 'Lançado por outra pessoa', grupo: 'Pessoas', tipo: 'sn', sql: "IF(a.USUARIO_ID <> a.COLABORADOR_ID, 'S', 'N')" },
		get projeto() { return { rotulo: 'Projeto (descrição)', grupo: 'Projeto', tipo: 'texto', sql: NOME.projeto() }; },
		projeto_codigo: { rotulo: 'Projeto (código)', grupo: 'Projeto', tipo: 'numero', sql: 'a.PROJETO_ID' },
		get atividade() { return { rotulo: 'Atividade', grupo: 'Projeto', tipo: 'texto', sql: NOME.atividade(), semValor: 'a.ATIVIDADE_ID IS NULL' }; },
		get tarefa() { return { rotulo: 'Tarefa (título)', grupo: 'Projeto', tipo: 'texto', sql: NOME.tarefa(), semValor: 'a.TAREFA_ID IS NULL' }; },
		tarefa_codigo: { rotulo: 'Tarefa (código)', grupo: 'Projeto', tipo: 'numero', sql: 'a.TAREFA_ID' },
		custo_hora: { rotulo: 'Custo/hora', grupo: 'Custo', tipo: 'numero', unidade: 'R$', sql: 'a.CUSTO_HORA', permissao: PERMISSAO_CUSTO, semValor: 'a.CUSTO_HORA IS NULL' },
		custo: { rotulo: 'Custo das horas', grupo: 'Custo', tipo: 'numero', unidade: 'R$', sql: CUSTO, permissao: PERMISSAO_CUSTO },
		data_cadastro: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', sql: 'DATE(a.DATA_CADASTRO)' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela: colaborador (nome e quem lançou), onde (projeto, atividade e tarefa),
 * horas (duração com o horário abaixo) e situacao (selo).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Lançamento', tipo: 'numero', dado: 'id', ordem: 'id' },
		data: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		colaborador: { rotulo: 'Colaborador', grupo: 'Pessoas', tipo: 'colaborador', padrao: true, dado: 'nome_colaborador', ordem: 'nome_colaborador' },
		onde: { rotulo: 'Projeto / tarefa', grupo: 'Projeto', tipo: 'onde', padrao: true, dado: 'nome_projeto', ordem: 'nome_projeto' },
		descricao: { rotulo: 'O que foi feito', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'descricao' },
		horas: { rotulo: 'Horas', grupo: 'Lançamento', tipo: 'horas', fixa: true, padrao: true, dado: 'minutos', ordem: 'minutos' },
		faturavel: { rotulo: 'Faturável', grupo: 'Lançamento', tipo: 'sn', dado: 'faturavel', ordem: 'faturavel' },
		situacao: { rotulo: 'Situação', grupo: 'Aprovação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		origem: { rotulo: 'Origem', grupo: 'Lançamento', tipo: 'origem', dado: 'origem', ordem: 'origem' },
		atividade: { rotulo: 'Atividade', grupo: 'Projeto', tipo: 'texto', dado: 'nome_atividade', ordem: 'nome_atividade' },
		tarefa: { rotulo: 'Tarefa', grupo: 'Projeto', tipo: 'texto', dado: 'nome_tarefa', ordem: 'nome_tarefa' },
		custo_hora: { rotulo: 'Custo/hora', grupo: 'Custo', tipo: 'moeda', dado: 'custo_hora', ordem: 'custo_hora', permissao: PERMISSAO_CUSTO },
		custo: { rotulo: 'Custo', grupo: 'Custo', tipo: 'moeda', dado: 'custo', ordem: 'custo', permissao: PERMISSAO_CUSTO },
		aprovador: { rotulo: 'Aprovado/rejeitado por', grupo: 'Aprovação', tipo: 'texto', dado: 'nome_aprovador', ordem: 'nome_aprovador' },
		motivo_rejeicao: { rotulo: 'Motivo da rejeição', grupo: 'Aprovação', tipo: 'texto', dado: 'motivo_rejeicao' },
		lancado_por: { rotulo: 'Lançado por', grupo: 'Pessoas', tipo: 'texto', dado: 'nome_lancado_por', ordem: 'nome_lancado_por' },
		data_cadastro: { rotulo: 'Lançado em', grupo: 'Lançamento', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

const ATALHOS = [
	{ nome: 'Aguardando aprovação', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['L'] }] } },
	{ nome: 'Rejeitados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R'] }] } },
	{ nome: 'Não faturáveis', definicao: { op: 'E', itens: [{ campo: 'faturavel', operador: 'nao' }] } },
	{ nome: 'Sem tarefa (direto na atividade ou no projeto)', definicao: { op: 'E', itens: [{ campo: 'tarefa', operador: 'vazio' }] } },
	{ nome: 'Lançados por outra pessoa', definicao: { op: 'E', itens: [{ campo: 'lancado_por_outro', operador: 'sim' }] } },
	{ nome: 'Mais de 8 horas', definicao: { op: 'E', itens: [{ campo: 'horas', operador: 'maior', valor: 8 }] } },
];
const OPCOES = { situacao: SITUACOES, origem: ORIGENS };

/** Campos de custo só com 1046.04 (supervisor e acesso restrito passam pelo verificarPermissao). */
async function permitido(req) {
	const custo = await helper.verificarPermissao(PERMISSAO_CUSTO, req.userId);
	return (chave, def) => !def || !def.permissao || (def.permissao === PERMISSAO_CUSTO && custo);
}

/** GET /projeto_apontamento/filtros */
async function catalogo(req, res) {
	try {
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (OPCOES[c.campo] ? { ...c, opcoes: OPCOES[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos apontamentos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, NOME, HORAS, CUSTO, SITUACOES, ORIGENS, PERMISSAO_CUSTO };
