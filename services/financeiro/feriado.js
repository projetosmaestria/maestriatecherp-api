const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/financeiro/feriado_filtros');

/*
 * Financeiro > Cadastros > Feriados (SAX desktop: PEDAGOGICO/forms_consulta/u_consultaferiado.pas,
 * forms_cadastro/u_cadastroferiado.pas e data_module/u_dm_feriado.pas; o menu Financeiro abre a consulta com Tag 1,
 * sem a turma e sem o "feriado pedagógico"). Regras do cadastro, sem HTTP:
 *   - tabela ${prefixo}_pedagogico.feriado (6º banco, sem conexão própria: SQL pela conexão principal, que está no
 *     mesmo servidor); cada registro é um período (início e fim) de uma empresa (filial);
 *   - booleanos gravados como texto 'True'/'False', como o desktop (TIPO_PEDAGOGICO, TIPO_ADMINISTRATIVO,
 *     REPLICAR_PERFIL, SITUACAO = 'True' ativo); DATA_CADASTRO na inclusão e DATA_ALTERACAO na alteração;
 *   - empresa obrigatória e liberada ao usuário; descrição obrigatória (até 100, como digitada); período obrigatório
 *     com o fim igual ou depois do início; o mesmo período na mesma empresa (sem turma) não repete;
 *   - feriado pedagógico (dia sem aula) e o da turma (aula justificada em Pedagogia > Turmas) também são alterados e
 *     excluídos aqui (decisão 12 de Turmas, 20/12/2026): ao gravar ou excluir, as turmas afetadas (as da empresa, no
 *     período, ou a própria turma) têm a pré-pauta recalculada (services/pedagogia/pre_pauta.js recalcularAfetadas); a
 *     turma do feriado não muda pela web;
 *   - listagem, leitura e exclusão seguem as empresas liberadas ao usuário (principal.usuario_filial);
 *   - banco sem o _pedagogico ou sem a tabela responde com aviso claro, sem criar nada.
 * As regras quebradas viram ErroFeriado com o tipo do problema.
 */

class ErroFeriado extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de feriados (banco do Pedagógico). Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const TAMANHO_DESCRICAO = 100;

const PED = () => bancoEmpresa.banco('pedagogico');
const PRI = () => bancoEmpresa.banco('principal');
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const dataBr = (iso) => String(iso || '').split('-').reverse().join('/');
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const sn = (v) => (v === true || v === 'S' || v === 's' || v === 1 || v === '1' || v === 'true' || v === 'True' ? 'S' : 'N');
const textoBool = (v) => (v === 'S' ? 'True' : 'False');

// Estrutura do banco do Pedagógico (lida uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		try {
			const tabelas = (await consultar(`SHOW TABLES FROM ${PED()}`)).map((l) => String(Object.values(l)[0]).toLowerCase());
			cache.feriado = tabelas.includes('feriado');
			cache.turma = tabelas.includes('turma');
		} catch (erro) {
			if (codigoDoErro(erro) !== 'ER_BAD_DB_ERROR') throw erro;
			cache.feriado = false;
			cache.turma = false;
		}
		cache.pronta = true;
	}
	if (!cache.feriado) throw new ErroFeriado('sem_tabela', SEM_TABELA);
	return cache;
}

/** FROM com a empresa e (se o banco tiver) a turma. Apelidos: f feriado, e empresa, t turma. */
function origem({ turma }) {
	return `${PED()}.feriado f
		LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = f.LIG_ID_EMPRESA
		${turma ? `LEFT JOIN ${PED()}.turma t ON t.ID_TURMA = f.TURMA_ID AND f.TURMA_ID > 0` : ''}`;
}

const campoTurma = ({ turma }) => (turma ? "IFNULL(t.DESCRICAO, '')" : "''");
const camposRegistro = (estr) => `f.ID_FERIADO codigo, f.LIG_ID_EMPRESA filial, ${filtros.SQL.EMPRESA} empresa, IFNULL(e.CIDADE, '') cidade,
	f.DESCRICAO descricao, DATE_FORMAT(f.PERIODO_INICIAL, '%Y-%m-%d') data_inicial, DATE_FORMAT(f.PERIODO_FINAL, '%Y-%m-%d') data_final,
	${filtros.SQL.DIAS} dias, ${filtros.SQL.ADMINISTRATIVO} administrativo, ${filtros.SQL.PEDAGOGICO} pedagogico, ${filtros.SQL.ATIVO} ativo,
	IFNULL(f.TURMA_ID, 0) turma_id, ${campoTurma(estr)} turma, ${filtros.SQL.SO_DESKTOP} do_pedagogico, 'N' somente_desktop,
	IF(f.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(f.DATA_CADASTRO, '%Y-%m-%d'), '') data_cadastro,
	IF(f.DATA_ALTERACAO > '1900-01-01', DATE_FORMAT(f.DATA_ALTERACAO, '%Y-%m-%d'), '') data_alteracao`;
const formatar = (l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo), filial: Number(l.filial), dias: Number(l.dias), turma_id: Number(l.turma_id) });

/** Empresas (filiais) liberadas ao usuário, para o formulário e o filtro: [{ filial, nome, cidade }]. */
async function empresas(req) {
	const condicao = await filiais.condicao(req, 'e.FILIAL');
	const linhas = await consultar(`SELECT e.FILIAL filial, ${filtros.SQL.EMPRESA_NOME} nome, IFNULL(e.CIDADE, '') cidade, IFNULL(e.ESTADO, '') uf
		FROM ${PRI()}.empresas e WHERE 1 = 1 ${condicao} ORDER BY e.FILIAL`);
	return linhas.map((l) => ({ ...l, filial: Number(l.filial) }));
}

/** Lê um feriado (null se não existir ou se a empresa dele não estiver liberada ao usuário). */
async function ler(codigo, req) {
	const estr = await estrutura();
	const condicao = await filiais.condicao(req, 'f.LIG_ID_EMPRESA');
	const [linha] = await consultar(`SELECT ${camposRegistro(estr)} FROM ${origem(estr)} WHERE f.ID_FERIADO = :codigo ${condicao}`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo, req) {
	const feriado = await ler(codigo, req);
	if (!feriado) throw new ErroFeriado('nao_encontrado', `Feriado ${codigo} não encontrado.`);
	return feriado;
}

/** Lê e confere o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo = {}) {
	const dados = {
		filial: Number.parseInt(corpo.filial, 10) || 0,
		descricao: String(corpo.descricao ?? '').trim(),
		data_inicial: String(corpo.data_inicial || '').slice(0, 10),
		data_final: String(corpo.data_final || '').slice(0, 10),
		administrativo: sn(corpo.administrativo),
		// Dia sem aula (Pedagógico); sem o campo, mantém o gravado
		pedagogico: corpo.pedagogico === undefined ? null : sn(corpo.pedagogico),
		ativo: corpo.ativo === undefined ? 'S' : sn(corpo.ativo),
	};
	const problemas = [];
	if (dados.filial <= 0) problemas.push('Informe a empresa.');
	if (!dados.descricao) problemas.push('Informe a descrição do feriado.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	const inicioOk = dataValida(dados.data_inicial);
	const fimOk = dataValida(dados.data_final);
	if (!inicioOk) problemas.push('Informe o período inicial.');
	if (!fimOk) problemas.push('Informe o período final.');
	if (inicioOk && fimOk && dados.data_final < dados.data_inicial) problemas.push('O período final não pode ser antes do inicial.');
	return { dados, problemas };
}

/** Valida tudo (empresa liberada e período repetido) e devolve os dados, ou lança ErroFeriado('invalido') com a lista. */
async function validar(corpo, req, codigoAtual = 0) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.filial > 0) {
		const [empresa] = await consultar(`SELECT FILIAL FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: dados.filial });
		if (!empresa) problemas.push(`Empresa ${dados.filial} não encontrada.`);
		else if (!(await filiais.liberada(req, dados.filial))) problemas.push(`A empresa ${dados.filial} não está liberada para você.`);
	}
	if (!problemas.length) {
		const [repetido] = await consultar(`SELECT f.ID_FERIADO codigo, f.DESCRICAO descricao FROM ${PED()}.feriado f
			WHERE f.LIG_ID_EMPRESA = :filial AND f.PERIODO_INICIAL = :inicio AND f.PERIODO_FINAL = :fim
			  AND IFNULL(f.TURMA_ID, 0) = 0 AND f.ID_FERIADO <> :codigo LIMIT 1`,
		{ filial: dados.filial, inicio: dados.data_inicial, fim: dados.data_final, codigo: codigoAtual });
		if (repetido) {
			const periodo = dados.data_inicial === dados.data_final ? `do dia ${dataBr(dados.data_inicial)}` : `de ${dataBr(dados.data_inicial)} a ${dataBr(dados.data_final)}`;
			problemas.push(`Já existe o feriado "${repetido.descricao}" ${periodo} nesta empresa (código ${helper.verificarCodificarPk(repetido.codigo)}).`);
		}
	}
	if (problemas.length) throw new ErroFeriado('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Busca rápida: palavras na descrição ou na empresa (todas precisam aparecer), ou o código. */
function condicaoTexto(texto, repl) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		return `(f.DESCRICAO LIKE :p${i} OR ${filtros.SQL.EMPRESA} LIKE :p${i})`;
	});
	let sql = `(${partes.join(' AND ')})`;
	if (palavras.length === 1 && /^\d+$/.test(palavras[0])) {
		repl.codigoTexto = codigoReal(palavras[0]);
		sql = `(${sql} OR f.ID_FERIADO = :codigoTexto)`;
	}
	return sql;
}

/**
 * Listagem: busca, empresa, período (feriados que tocam o período), situação (ativos|inativos|todos, padrão ativos),
 * tipo (administrativos|pedagogicos|todos), filtro avançado, colunas, ordem e página. Só empresas liberadas.
 */
async function listar(q, { permitido, req }) {
	const estr = await estrutura();
	const where = ['1 = 1'];
	const repl = {};
	const texto = condicaoTexto(q.texto, repl);
	if (texto) where.push(texto);
	const filial = Number.parseInt(q.filial, 10);
	if (filial > 0) { where.push('f.LIG_ID_EMPRESA = :filial'); repl.filial = filial; }
	if (dataValida(q.data_inicial)) { where.push('f.PERIODO_FINAL >= :dataInicial'); repl.dataInicial = q.data_inicial; }
	if (dataValida(q.data_final)) { where.push('f.PERIODO_INICIAL <= :dataFinal'); repl.dataFinal = q.data_final; }
	const situacao = ['ativos', 'inativos', 'todos'].includes(q.situacao) ? q.situacao : 'ativos';
	if (situacao !== 'todos') where.push(`${filtros.SQL.ATIVO} = '${situacao === 'ativos' ? 'S' : 'N'}'`);
	if (q.tipo === 'administrativos') where.push(`${filtros.SQL.ADMINISTRATIVO} = 'S'`);
	if (q.tipo === 'pedagogicos') where.push(`${filtros.SQL.SO_DESKTOP} = 'S'`);
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroFeriado('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = `WHERE ${where.join(' AND ')}${await filiais.condicao(req, 'f.LIG_ID_EMPRESA')}`;
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${origem(estr)} ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${camposRegistro(estr)}${selectExtras} FROM ${origem(estr)} ${condicao}
		ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total: Number(total), data: linhas.map(formatar) };
}

// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = () => ({
	codigo: 'f.ID_FERIADO', descricao: 'f.DESCRICAO', periodo: 'f.PERIODO_INICIAL', data_inicial: 'f.PERIODO_INICIAL',
	data_final: 'f.PERIODO_FINAL', empresa: 'f.LIG_ID_EMPRESA', dias: filtros.SQL.DIAS, administrativo: filtros.SQL.ADMINISTRATIVO,
	pedagogico: filtros.SQL.PEDAGOGICO, ativo: filtros.SQL.ATIVO, data_cadastro: 'f.DATA_CADASTRO', data_alteracao: 'f.DATA_ALTERACAO',
});

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const mapa = ORDENACOES();
		if (pedida && mapa[pedida.campo]) return `${mapa[pedida.campo]} ${direcao}, f.ID_FERIADO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, f.PERIODO_INICIAL DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Período inicial mais recente primeiro
	return 'f.PERIODO_INICIAL DESC, f.ID_FERIADO DESC';
}

/** Recalcula a pré-pauta das turmas afetadas pelos feriados (antes e depois); devolve { turmas, avisos }. */
function recalcularTurmas(lista, req) {
	return require('../pedagogia/pre_pauta').recalcularAfetadas(lista.filter(Boolean).map((f) => ({
		filial: Number(f.filial) || 0, turma: Number(f.turma_id) || 0, inicio: f.data_inicial, fim: f.data_final,
		pedagogico: f.pedagogico === 'S' || Number(f.turma_id) > 0,
	})), req);
}

async function incluir(corpo, req) {
	const dados = await validar(corpo, req);
	const [codigo] = await principal.query(`INSERT INTO ${PED()}.feriado
		(LIG_ID_EMPRESA, DESCRICAO, TIPO_PEDAGOGICO, TIPO_ADMINISTRATIVO, PERIODO_INICIAL, PERIODO_FINAL, REPLICAR_PERFIL, SITUACAO,
		 DATA_CADASTRO, DATA_ALTERACAO, SINCRONIZADO, TURMA_ID)
		VALUES (:filial, :descricao, :pedagogico, :administrativo, :data_inicial, :data_final, 'False', :ativo, :hoje, NULL, 0, 0)`,
	{ replacements: { ...dados, pedagogico: textoBool(dados.pedagogico || 'N'), administrativo: textoBool(dados.administrativo), ativo: textoBool(dados.ativo), hoje: hoje() }, type: QueryTypes.INSERT });
	const feriado = await lerOuFalhar(codigo, req);
	return { ...feriado, recalculo: await recalcularTurmas([feriado], req) };
}

/** Devolve { antes, depois, recalculo } para o log e a resposta. Turma e "replicar" não mudam pela web. */
async function alterar(id, corpo, req) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, req);
	const dados = await validar(corpo, req, codigo);
	await principal.query(`UPDATE ${PED()}.feriado SET LIG_ID_EMPRESA = :filial, DESCRICAO = :descricao, TIPO_ADMINISTRATIVO = :administrativo,
		TIPO_PEDAGOGICO = IF(:pedagogico IS NULL, TIPO_PEDAGOGICO, :pedagogico),
		PERIODO_INICIAL = :data_inicial, PERIODO_FINAL = :data_final, SITUACAO = :ativo, DATA_ALTERACAO = :hoje WHERE ID_FERIADO = :codigo`,
	{ replacements: { ...dados, pedagogico: dados.pedagogico === null ? null : textoBool(dados.pedagogico), administrativo: textoBool(dados.administrativo), ativo: textoBool(dados.ativo), hoje: hoje(), codigo }, type: QueryTypes.UPDATE });
	const depois = await lerOuFalhar(codigo, req);
	return { antes, depois, recalculo: await recalcularTurmas([antes, depois], req) };
}

/**
 * Exclui os feriados informados, tudo ou nada: se algum não existir (ou for de empresa não liberada), nenhum é
 * excluído. Devolve os registros excluídos (para o log) e o recálculo das turmas afetadas.
 */
async function excluir(ids, req) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroFeriado('invalido', 'Informe os feriados a excluir.');
	const registros = (await Promise.all(codigos.map((c) => ler(c, req)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroFeriado('nao_encontrado', `Feriado(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	await principal.query(`DELETE FROM ${PED()}.feriado WHERE ID_FERIADO IN (:codigos)`, { replacements: { codigos }, type: QueryTypes.DELETE });
	registros.recalculo = await recalcularTurmas(registros, req);
	return registros;
}

module.exports = { ErroFeriado, lerDados, validar, ler: lerOuFalhar, empresas, listar, incluir, alterar, excluir };
