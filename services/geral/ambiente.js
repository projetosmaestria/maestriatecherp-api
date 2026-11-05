const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const Ambiente = require('../../models/geral/ambiente');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/ambiente_filtros');

/*
 * Cadastros > Ambientes (SAX desktop: VENDAS/Ambientes.pas e CadAmbiente.pas): regras do cadastro, sem HTTP.
 *   - descrição obrigatória, até 100 caracteres (como o desktop), sem repetir (sem diferenciar maiúsculas/minúsculas);
 *   - setor do estoque opcional; se informado, precisa existir e estar ativo (o desktop grava 0 para "sem setor");
 *   - ambiente usado em itens de orçamento ou de produção não é excluído (o desktop não conferia).
 * As regras quebradas viram ErroAmbiente com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 100;
const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PRODUCAO = () => bancoEmpresa.banco('producao');

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroAmbiente extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

// Onde o ambiente é usado (uma consulta por tabela para todos os códigos; tabela que o cliente não tem é ignorada)
const USOS = () => [
	{ nome: 'item(ns) de orçamento', sql: `SELECT AMBIENTE codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.pro_orca WHERE AMBIENTE IN (:codigos) GROUP BY AMBIENTE` },
	{ nome: 'item(ns) de produção', sql: `SELECT AMBIENTE_ID codigo, COUNT(*) qtd FROM ${PRODUCAO()}.ped_prod WHERE AMBIENTE_ID IN (:codigos) GROUP BY AMBIENTE_ID` },
];
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];

// Função, não constante: SETOR() monta o SQL com o prefixo da empresa, que só existe durante a requisição
// (calculado no carregamento do arquivo, derrubava a API ao subir com "Empresa não identificada")
const ORDENACOES = () => ({ codigo: 'codigo', descricao: 'descricao', setor: Sequelize.literal(filtros.SETOR()) });

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const descricao = String(corpo.descricao ?? '').trim();
	const setor = corpo.setor_estoque_id && typeof corpo.setor_estoque_id === 'object' ? corpo.setor_estoque_id.codigo : corpo.setor_estoque_id;
	const dados = { descricao, setor_estoque_id: Number(setor) > 0 ? Number(setor) : 0 };
	const problemas = [];
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	return { dados, problemas };
}

/** Problemas que dependem do banco: descrição repetida e setor inexistente ou inativo. */
async function problemasNoBanco(dados, codigoAtual) {
	const problemas = [];
	if (dados.descricao) {
		const [repetido] = await consultar(
			'SELECT CODIGO codigo FROM ambientes WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND CODIGO <> :codigo LIMIT 1',
			{ descricao: dados.descricao, codigo: codigoAtual || 0 });
		if (repetido) problemas.push(`Já existe o ambiente "${dados.descricao}" (código ${repetido.codigo}).`);
	}
	if (dados.setor_estoque_id) {
		const [setor] = await consultar(`SELECT ATIVO ativo FROM ${PRINCIPAL()}.setores WHERE CODIGO = :setor`, { setor: dados.setor_estoque_id });
		if (!setor) problemas.push(`Setor do estoque ${dados.setor_estoque_id} não encontrado.`);
		else if (setor.ativo !== 'S') problemas.push(`O setor do estoque ${dados.setor_estoque_id} está inativo.`);
	}
	return problemas;
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroAmbiente('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	const { dados, problemas } = lerDados(corpo || {});
	problemas.push(...(await problemasNoBanco(dados, codigoAtual)));
	if (problemas.length) throw new ErroAmbiente('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Registro no formato da tela e do log (código codificado, setor com nome). */
async function ler(codigo) {
	const [linha] = await consultar(`SELECT a.CODIGO codigo, a.DESCRICAO descricao, IFNULL(a.SETOR_ESTOQUE_ID, 0) setor_estoque_id, s.NOME setor_nome
		FROM ambientes a LEFT JOIN ${PRINCIPAL()}.setores s ON s.CODIGO = a.SETOR_ESTOQUE_ID WHERE a.CODIGO = :codigo`, { codigo });
	if (!linha) return null;
	return { ...linha, codigo: helper.verificarCodificarPk(linha.codigo), setor_nome: linha.setor_nome || '' };
}

async function lerOuFalhar(codigo) {
	const ambiente = await ler(codigo);
	if (!ambiente) throw new ErroAmbiente('nao_encontrado', `Ambiente ${codigo} não encontrado.`);
	return ambiente;
}

/** Listagem: busca (palavras da descrição ou código), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido }) {
	const where = [];
	const texto = String(q.texto || '').trim();
	if (texto) {
		// Como o desktop: todas as palavras na descrição, ou o código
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
			if (erro instanceof ErroFiltro) throw new ErroAmbiente('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (q.somente_total === '1') return { total: await Ambiente.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, extras),
		attributes: { include: [[Sequelize.literal(filtros.SETOR()), 'setor_nome'], ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] },
	};
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	if (limite > 0) {
		consulta.limit = limite;
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [total, data] = await Promise.all([Ambiente.count({ where: condicao }), Ambiente.findAll(consulta)]);
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ordenacoes = ORDENACOES();
		if (pedida && ordenacoes[pedida.campo]) return [[ordenacoes[pedida.campo], direcao], ['codigo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['descricao', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [['descricao', 'ASC'], ['codigo', 'ASC']];
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const ambiente = await Ambiente.create(dados);
	return ler(codigoReal(ambiente.codigo));
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await Ambiente.update(dados, { where: { codigo } });
	return { antes, depois: await ler(codigo) };
}

/** Usos de cada ambiente: Map código → ['3 item(ns) de orçamento', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			for (const linha of await consultar(uso.sql, { codigos })) {
				const lista = porCodigo.get(Number(linha.codigo)) || [];
				lista.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(Number(linha.codigo), lista);
			}
		} catch (erro) {
			if (!TABELA_AUSENTE.includes(erro && erro.original && erro.original.code)) throw erro;
		}
	}
	return porCodigo;
}

/**
 * Exclui os ambientes informados, tudo ou nada: se algum não existir ou estiver em uso, nenhum é excluído.
 * Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroAmbiente('invalido', 'Informe os ambientes a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroAmbiente('nao_encontrado', `Ambiente(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros
			.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, descricao: r.descricao, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroAmbiente('em_uso', `Nenhum ambiente foi excluído. Em uso: ${lista}.`, { bloqueados });
	}

	await Ambiente.destroy({ where: { codigo: { [Op.in]: codigos } } });
	return registros;
}

module.exports = { TAMANHO_DESCRICAO, ErroAmbiente, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir };
