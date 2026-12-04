const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const CentroDistribuicao = require('../../models/geral/centro_distribuicao');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/centro_distribuicao_filtros');

/*
 * Cadastros > Centros de distribuição (SAX desktop: VENDAS/uFrmCentrosdeDistribuicao.pas e
 * uFrmCadCentrosdeDistribuicao.pas): regras do cadastro, sem HTTP.
 *   - descrição obrigatória, em maiúsculas, até 100 caracteres, sem repetir (sem diferenciar maiúsculas);
 *   - código TrayCorp só com números (a coluna é numérica; o desktop gravava 0 quando havia letras);
 *     códigos Precode e Intelipost até 50 caracteres; vazio grava nulo;
 *   - novo nasce ativo; data de cadastro gravada na inclusão e mantida na alteração;
 *   - centro usado pelas integrações não é excluído (o desktop excluía sem conferir e deixava vínculos
 *     apontando para um centro inexistente); a mensagem sugere inativar;
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroCentroDistribuicao com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 100;
const TAMANHO_CODIGO = 50;
const LIMITE_TRAYCORP = 2147483647;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroCentroDistribuicao extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de centros de distribuição. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const PRINCIPAL = () => bancoEmpresa.banco('principal');

/*
 * Onde o centro é usado (todas guardam o código interno do centro): vínculos de produtos, grades e padronizados
 * das integrações (publico, código como texto) e setores de estoque das integrações (principal).
 * Tabela que o cliente não tem é ignorada.
 */
const USOS = () => [
	{ nome: 'produto(s) na Precode', sql: 'SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM produto_cd_precode_ids WHERE CENTRO_DISTRIBUICAO_ID IN (:textos) GROUP BY CENTRO_DISTRIBUICAO_ID' },
	{ nome: 'grade(s) na Precode', sql: 'SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM grade_cd_precode_ids WHERE CENTRO_DISTRIBUICAO_ID IN (:textos) GROUP BY CENTRO_DISTRIBUICAO_ID' },
	{ nome: 'produto(s) na Tray', sql: 'SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM produto_cd_tray_ids WHERE CENTRO_DISTRIBUICAO_ID IN (:textos) GROUP BY CENTRO_DISTRIBUICAO_ID' },
	{ nome: 'grade(s) na Tray', sql: 'SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM grade_cd_tray_ids WHERE CENTRO_DISTRIBUICAO_ID IN (:textos) GROUP BY CENTRO_DISTRIBUICAO_ID' },
	{ nome: 'padronizado(s) na Tray', sql: 'SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM padronizado_cd_tray_ids WHERE CENTRO_DISTRIBUICAO_ID IN (:textos) GROUP BY CENTRO_DISTRIBUICAO_ID' },
	{ nome: 'produto(s) na TrayCorp', sql: 'SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM produto_cd_traycorp_ids WHERE CENTRO_DISTRIBUICAO_ID IN (:textos) GROUP BY CENTRO_DISTRIBUICAO_ID' },
	{ nome: 'grade(s) na TrayCorp', sql: 'SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM grade_cd_traycorp_ids WHERE CENTRO_DISTRIBUICAO_ID IN (:textos) GROUP BY CENTRO_DISTRIBUICAO_ID' },
	{ nome: 'setor(es) de empresa na Precode', sql: `SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.empresas_setores_precode WHERE CENTRO_DISTRIBUICAO_ID IN (:codigos) GROUP BY CENTRO_DISTRIBUICAO_ID` },
	{ nome: 'setor(es) na Intelipost', sql: `SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.integracao_intelipost_setor_est WHERE CENTRO_DISTRIBUICAO_ID IN (:codigos) GROUP BY CENTRO_DISTRIBUICAO_ID` },
	{ nome: 'setor(es) na Tray', sql: `SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.integracao_tray_setor_estoq WHERE CENTRO_DISTRIBUICAO_ID IN (:codigos) GROUP BY CENTRO_DISTRIBUICAO_ID` },
	{ nome: 'setor(es) na TrayCorp', sql: `SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.integracao_traycorp_setor_estoq WHERE CENTRO_DISTRIBUICAO_ID IN (:codigos) GROUP BY CENTRO_DISTRIBUICAO_ID` },
	{ nome: 'setor(es) na Web Continental', sql: `SELECT CENTRO_DISTRIBUICAO_ID codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.integracao_webcontinental_setor WHERE CENTRO_DISTRIBUICAO_ID IN (:codigos) GROUP BY CENTRO_DISTRIBUICAO_ID` },
];
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];
const ORDENACOES = ['codigo', 'descricao', 'precode_id', 'traycorp_id', 'intelipost_id', 'ativo'];

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);

// A tabela é lida uma vez por empresa (bancos muito antigos não a têm)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function exigirTabela() {
	const cache = estruturaCache();
	if (cache.existe === undefined) cache.existe = (await consultar("SHOW TABLES LIKE 'centro_distribuicao'")).length > 0;
	if (!cache.existe) throw new ErroCentroDistribuicao('sem_tabela', SEM_TABELA);
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const textoLivre = (campo) => String(corpo[campo] ?? '').trim();
	const traycorp = textoLivre('traycorp_id');
	const dados = {
		descricao: textoLivre('descricao').toUpperCase(),
		ativo: corpo.ativo === false || corpo.ativo === 'N' ? 'N' : 'S',
		traycorp_id: traycorp === '' ? null : Number(traycorp),
		precode_id: textoLivre('precode_id') || null,
		intelipost_id: textoLivre('intelipost_id') || null,
	};
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	if (traycorp !== '' && (!/^\d+$/.test(traycorp) || dados.traycorp_id > LIMITE_TRAYCORP)) problemas.push('O código TrayCorp deve ter só números.');
	if ((dados.precode_id || '').length > TAMANHO_CODIGO) problemas.push(`O código Precode deve ter até ${TAMANHO_CODIGO} caracteres.`);
	if ((dados.intelipost_id || '').length > TAMANHO_CODIGO) problemas.push(`O código Intelipost deve ter até ${TAMANHO_CODIGO} caracteres.`);
	return { dados, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroCentroDistribuicao('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	await exigirTabela();
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.descricao && !problemas.length) {
		const [repetido] = await consultar('SELECT ID codigo FROM centro_distribuicao WHERE UPPER(TRIM(DESCRICAO)) = :descricao AND ID <> :codigo LIMIT 1',
			{ descricao: dados.descricao, codigo: codigoAtual || 0 });
		if (repetido) problemas.push(`Já existe o centro de distribuição "${dados.descricao}" (código ${helper.verificarCodificarPk(repetido.codigo)}).`);
	}
	if (problemas.length) throw new ErroCentroDistribuicao('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Registro no formato da tela e do log (código codificado, data ISO, códigos vazios como ''). */
async function ler(codigo) {
	await exigirTabela();
	const [linha] = await consultar(`SELECT ID codigo, DESCRICAO descricao, ATIVO ativo, IFNULL(CAST(TRAYCORP_ID AS CHAR), '') traycorp_id,
		IFNULL(PRECODE_ID, '') precode_id, IFNULL(INTELIPOST_ID, '') intelipost_id,
		IF(DATA_CADASTRO > '1900-01-01', DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i'), '') data_cadastro
		FROM centro_distribuicao WHERE ID = :codigo`, { codigo });
	return linha ? { ...linha, codigo: helper.verificarCodificarPk(linha.codigo) } : null;
}

async function lerOuFalhar(codigo) {
	const centro = await ler(codigo);
	if (!centro) throw new ErroCentroDistribuicao('nao_encontrado', `Centro de distribuição ${codigo} não encontrado.`);
	return centro;
}

/** Listagem: situação, busca (palavras da descrição ou código), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido }) {
	await exigirTabela();
	const where = [];
	if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const busca = [{ [Op.and]: palavras.map((p) => ({ descricao: { [Op.like]: `%${p}%` } })) }];
		if (palavras.length === 1 && /^\d+$/.test(palavras[0])) busca.push({ codigo: codigoReal(palavras[0]) });
		where.push({ [Op.or]: busca });
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => publico.escape(v))) });
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroCentroDistribuicao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (q.somente_total === '1') return { total: await CentroDistribuicao.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, extras),
		attributes: { exclude: ['data_cadastro'], include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) },
	};
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	if (limite > 0) {
		consulta.limit = limite;
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [total, data] = await Promise.all([CentroDistribuicao.count({ where: condicao }), CentroDistribuicao.findAll(consulta)]);
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES.includes(pedida.campo)) return [[pedida.campo, direcao], ['codigo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['descricao', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [['descricao', 'ASC'], ['codigo', 'ASC']];
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const centro = await CentroDistribuicao.create({ ...dados, data_cadastro: Sequelize.fn('NOW') });
	return ler(codigoReal(centro.codigo));
}

/** Devolve { antes, depois } para o log. A data de cadastro não muda. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await CentroDistribuicao.update(dados, { where: { codigo } });
	return { antes, depois: await ler(codigo) };
}

/** Usos de cada centro: Map código -> ['2 setor(es) de empresa na Precode', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	const replacements = { codigos, textos: codigos.map(String) };
	for (const uso of USOS()) {
		try {
			for (const linha of await consultar(uso.sql, replacements)) {
				const codigo = Number(linha.codigo);
				const lista = porCodigo.get(codigo) || [];
				lista.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(codigo, lista);
			}
		} catch (erro) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(erro))) throw erro;
		}
	}
	return porCodigo;
}

/**
 * Exclui os centros informados, tudo ou nada: se algum não existir ou estiver em uso, nenhum é excluído.
 * Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroCentroDistribuicao('invalido', 'Informe os centros de distribuição a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroCentroDistribuicao('nao_encontrado', `Centro(s) de distribuição não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, descricao: r.descricao, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroCentroDistribuicao('em_uso', `Nenhum centro de distribuição foi excluído. Em uso: ${lista}. Para deixar de usar, inative o centro.`, { bloqueados });
	}

	try {
		await CentroDistribuicao.destroy({ where: { codigo: { [Op.in]: codigos } } });
	} catch (erro) {
		if (['ER_ROW_IS_REFERENCED_2', 'ER_ROW_IS_REFERENCED'].includes(codigoDoErro(erro))) {
			throw new ErroCentroDistribuicao('em_uso', 'Nenhum centro de distribuição foi excluído: ele ainda é usado em outro cadastro. Para deixar de usar, inative o centro.');
		}
		throw erro;
	}
	return registros;
}

module.exports = { ErroCentroDistribuicao, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir };
