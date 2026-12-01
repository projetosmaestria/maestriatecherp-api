const { PRODUCAO, comNome, opcoesDe, caseDe, calendarios, horarioInativoNovo, contar, qtd, ativoSql, filtroAtivo, tem } = require('./util');

/*
 * PPCP > Cadastros > Recursos (recursos). Regras do desktop (CadRecurso.pas / u_consultaRecurso.pas): nome
 * obrigatório e sem repetir; tipo operador (O) ou máquina (M); COD_TIPO aponta para operadores.CODIGO ou
 * maquinas.CODIGO conforme o tipo; horário de trabalho ("calendário" no desktop) opcional (0 = sem horário). Em uso (não exclui): etapas de roteiro
 * (itemoperacao.COD_RECURSO), operações das ordens de produção e paradas de máquina.
 */

const TIPOS = { O: 'Operador', M: 'Máquina' };
const QTD_ETAPAS = () => qtd(`${PRODUCAO}.itemoperacao i`, 'i.COD_RECURSO = r.CODIGO');
const NOME_TIPO = "TRIM(IF(r.TIPO = 'M', m.DESCRICAO, o.DESCRICAO))";

module.exports = {
	chave: 'recursos',
	tela: 'ppcp_recursos',
	item: '430',
	tabela: 'recursos',
	alias: 'r',
	colunasOpcionais: [['recursos', 'ATIVO'], ['horario', 'ATIVO']],
	nome: { singular: 'recurso', plural: 'recursos', artigo: 'o' },
	semUso: 'desmarque-o e exclua os demais, ou inative o cadastro (o recurso inativo continua nas etapas que já o usam)',

	select: () => `r.CODIGO codigo, r.NOME nome, r.TIPO tipo, ${caseDe('r.TIPO', TIPOS)} tipo_texto, r.COD_TIPO cod_tipo,
		${NOME_TIPO} nome_tipo, IF(r.TIPO = 'O', o.STATUS, NULL) status_operador, r.CALENDARIO calendario,
		TRIM(h.Descricao) nome_calendario, ${QTD_ETAPAS()} qtd_etapas, ${ativoSql('r', 'recursos')} ativo`,
	joins: () => `LEFT JOIN ${PRODUCAO}.maquinas m ON r.TIPO = 'M' AND m.CODIGO = r.COD_TIPO
		LEFT JOIN ${PRODUCAO}.operadores o ON r.TIPO = 'O' AND o.CODIGO = r.COD_TIPO
		LEFT JOIN ${PRODUCAO}.horario h ON h.CODIGO = r.CALENDARIO`,
	busca: { textos: ['r.NOME', 'm.DESCRICAO', 'o.DESCRICAO'], codigos: ['r.CODIGO'] },
	filtros: {
		ativo: filtroAtivo('r', 'recursos'),
		tipo: (v) => (TIPOS[v] ? ['r.TIPO = :tipo', { tipo: v }] : null),
	},
	ordenacoes: { ativo: 'ativo', codigo: 'r.CODIGO', nome: 'r.NOME', tipo: 'r.TIPO', nome_tipo: NOME_TIPO, nome_calendario: 'h.Descricao', qtd_etapas: 'qtd_etapas' },
	ordemPadrao: 'nome',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'r.CODIGO' },
		get ativo() { return { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativoSql('r', 'recursos') }; },
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'r.NOME' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'r.TIPO' },
		nome_tipo: { rotulo: 'Máquina ou operador', grupo: 'Identificação', tipo: 'texto', sql: NOME_TIPO },
		calendario: { rotulo: 'Horário de trabalho', grupo: 'Tempo', tipo: 'lista', sql: 'r.CALENDARIO', semValor: '(COALESCE(r.CALENDARIO, 0) = 0)' },
		get qtd_etapas() { return { rotulo: 'Etapas de roteiro que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_ETAPAS() }; },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Recurso', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'tipo_texto', ordem: 'tipo' },
		nome_tipo: { rotulo: 'Máquina ou operador', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nome_tipo', ordem: 'nome_tipo' },
		calendario: { rotulo: 'Horário de trabalho', grupo: 'Tempo', tipo: 'texto', padrao: true, dado: 'nome_calendario', ordem: 'nome_calendario' },
		qtd_etapas: { rotulo: 'Etapas de roteiro', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_etapas', ordem: 'qtd_etapas' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Recursos do tipo máquina', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['M'] }] } },
		{ nome: 'Sem uso em roteiros', definicao: { op: 'E', itens: [{ campo: 'qtd_etapas', operador: 'igual', valor: 0 }] } },
	],
	opcoes: async (ctx) => ({ calendarios: await calendarios(ctx) }),
	opcoesFiltro: async (ctx) => ({ tipo: opcoesDe(TIPOS), calendario: await calendarios(ctx) }),

	async montar(body, { v, consultar, codigoAtual }) {
		const tipo = v.opcao('tipo', 'o tipo do recurso (operador ou máquina)', TIPOS, { padrao: 'O' });
		const dados = {
			NOME: v.texto('nome', 'o nome', { max: 100, obrigatorio: true }),
			TIPO: tipo,
			CALENDARIO: await v.vinculo('calendario', 'o horário de trabalho', `SELECT CODIGO FROM ${PRODUCAO}.horario WHERE CODIGO = :codigo`),
			COD_TIPO: tipo === 'M'
				? await v.vinculo('cod_tipo', 'a máquina', `SELECT CODIGO FROM ${PRODUCAO}.maquinas WHERE CODIGO = :codigo`, { obrigatorio: true })
				: await v.vinculo('cod_tipo', 'o operador', `SELECT CODIGO FROM ${PRODUCAO}.operadores WHERE CODIGO = :codigo`, { obrigatorio: true }),
		};
		// Horário inativo: só continua no recurso que já o usa
		if (await horarioInativoNovo(consultar, 'recursos', codigoAtual, dados.CALENDARIO)) v.problema('O horário de trabalho escolhido está inativo: escolha um horário ativo');
		return { dados };
	},
	unico: { coluna: 'NOME', mensagem: 'Já existe um recurso com este nome' },

	usos: () => [
		{ nome: 'etapa(s) de roteiro', sql: contar(`${PRODUCAO}.itemoperacao`, 'COD_RECURSO = :codigo') },
		{ nome: 'operação(ões) de ordem de produção', sql: contar(`${PRODUCAO}.operacao_producao`, 'COD_RECURSO = :codigo') },
		{ nome: 'parada(s) de máquina', sql: contar(`${PRODUCAO}.parada_maquina`, 'COD_RECURSO = :codigo') },
	],
	rotulos: { ativo: 'Situação', nome: 'Nome', tipo: 'Tipo', cod_tipo: 'Máquina ou operador', calendario: 'Horário de trabalho' },
	paraLog: (r) => ({
		ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo',
		nome: r.nome, tipo: TIPOS[r.tipo] || r.tipo, cod_tipo: comNome(r.cod_tipo, r.nome_tipo), calendario: comNome(r.calendario, r.nome_calendario),
	}),
	descricao: (r) => r.nome,
};
