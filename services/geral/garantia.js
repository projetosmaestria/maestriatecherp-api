const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const Garantia = require('../../models/geral/garantia');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/garantia_filtros');

/*
 * Cadastros > Garantias (SAX desktop: _Shared/forms_consulta/u_consultaGarantia.pas e
 * forms_cadastro/u_cadastroGarantia.pas): regras do cadastro, sem HTTP.
 *   - descrição obrigatória, em maiúsculas (como o desktop), até 255 caracteres, sem repetir;
 *   - garantia usada em produtos ou grades não é excluída (o desktop não conferia; nem todo banco tem a chave estrangeira);
 *   - banco sem a tabela garantia (versão antiga do desktop) responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroGarantia com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 255;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroGarantia extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

// Onde a garantia é usada (uma consulta por tabela para todos os códigos; tabela que o cliente não tem é ignorada)
const USOS = [
	{ nome: 'produto(s)', sql: 'SELECT GARANTIA_ID codigo, COUNT(*) qtd FROM cad_prod WHERE GARANTIA_ID IN (:codigos) GROUP BY GARANTIA_ID' },
	{ nome: 'grade(s)', sql: 'SELECT GARANTIA_ID codigo, COUNT(*) qtd FROM grades WHERE GARANTIA_ID IN (:codigos) GROUP BY GARANTIA_ID' },
];
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];
const SEM_TABELA = 'O banco desta empresa não tem o cadastro de garantias. Atualize o banco pelo MaestriaTech desktop e tente de novo.';

const ORDENACOES = { codigo: 'codigo', descricao: 'descricao' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);

/** Executa a operação trocando "tabela garantia não existe" por ErroGarantia('sem_tabela'). */
async function naTabela(operacao) {
	try {
		return await operacao();
	} catch (erro) {
		const semGarantia = codigoDoErro(erro) === 'ER_NO_SUCH_TABLE' && /\.garantia' doesn't exist/i.test(String(erro.message));
		if (semGarantia) throw new ErroGarantia('sem_tabela', SEM_TABELA);
		throw erro;
	}
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	// Grava como o usuário digitou (o desktop forçava maiúsculas); a repetição é conferida sem diferenciar maiúsculas
	const descricao = String(corpo.descricao ?? '').trim();
	const problemas = [];
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	return { dados: { descricao }, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroGarantia('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.descricao && !problemas.length) {
		const [repetida] = await consultar(
			'SELECT ID codigo FROM garantia WHERE UPPER(TRIM(DESCRICAO)) = :descricao AND ID <> :codigo LIMIT 1',
			{ descricao: dados.descricao.toUpperCase(), codigo: codigoAtual || 0 });
		if (repetida) problemas.push(`A garantia "${dados.descricao}" já foi cadastrada (código ${helper.verificarCodificarPk(repetida.codigo)}).`);
	}
	if (problemas.length) throw new ErroGarantia('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Registro no formato da tela e do log (código codificado). */
async function ler(codigo) {
	const [linha] = await consultar('SELECT ID codigo, DESCRICAO descricao FROM garantia WHERE ID = :codigo', { codigo });
	return linha ? { ...linha, codigo: helper.verificarCodificarPk(linha.codigo) } : null;
}

async function lerOuFalhar(codigo) {
	const garantia = await ler(codigo);
	if (!garantia) throw new ErroGarantia('nao_encontrado', `Garantia ${codigo} não encontrada.`);
	return garantia;
}

/** Listagem: busca (palavras da descrição ou código), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido }) {
	const where = [];
	const texto = String(q.texto || '').trim();
	if (texto) {
		const palavras = texto.split(/\s+/).map((p) => ({ descricao: { [Op.like]: `%${p}%` } }));
		const busca = [{ [Op.and]: palavras }];
		if (/^\d+$/.test(texto)) busca.push({ codigo: codigoReal(texto) });
		where.push({ [Op.or]: busca });
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => publico.escape(v))) });
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroGarantia('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (q.somente_total === '1') return { total: await Garantia.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, extras),
		attributes: { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) },
	};
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	if (limite > 0) {
		consulta.limit = limite;
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [total, data] = await Promise.all([Garantia.count({ where: condicao }), Garantia.findAll(consulta)]);
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['descricao', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [['descricao', 'ASC'], ['codigo', 'ASC']];
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const garantia = await Garantia.create(dados);
	return ler(codigoReal(garantia.codigo));
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await Garantia.update(dados, { where: { codigo } });
	return { antes, depois: await ler(codigo) };
}

/** Usos de cada garantia: Map código → ['3 produto(s)', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	for (const uso of USOS) {
		try {
			for (const linha of await consultar(uso.sql, { codigos })) {
				const lista = porCodigo.get(Number(linha.codigo)) || [];
				lista.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(Number(linha.codigo), lista);
			}
		} catch (erro) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(erro))) throw erro;
		}
	}
	return porCodigo;
}

/**
 * Exclui as garantias informadas, tudo ou nada: se alguma não existir ou estiver em uso, nenhuma é excluída.
 * Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroGarantia('invalido', 'Informe as garantias a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroGarantia('nao_encontrado', `Garantia(s) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros
			.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, descricao: r.descricao, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroGarantia('em_uso', `Nenhuma garantia foi excluída. Em uso: ${lista}.`, { bloqueados });
	}

	await Garantia.destroy({ where: { codigo: { [Op.in]: codigos } } });
	return registros;
}

module.exports = {
	TAMANHO_DESCRICAO,
	ErroGarantia,
	lerDados,
	validar: (corpo, codigoAtual) => naTabela(() => validar(corpo, codigoAtual)),
	ler: (codigo) => naTabela(() => lerOuFalhar(codigo)),
	listar: (q, opcoes) => naTabela(() => listar(q, opcoes)),
	incluir: (corpo) => naTabela(() => incluir(corpo)),
	alterar: (id, corpo) => naTabela(() => alterar(id, corpo)),
	usos,
	excluir: (ids) => naTabela(() => excluir(ids)),
};
