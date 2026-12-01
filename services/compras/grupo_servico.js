const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const GrupoServico = require('../../models/compra/grupo_servico');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/compra/grupo_servico_filtros');

/*
 * Cadastros > Serviços > Grupos (SAX desktop: _Shared/ServGrupos.pas e CadServGrupos.pas): regras do cadastro, sem HTTP.
 *   - nome obrigatório, até 50 caracteres, sem repetir (sem diferenciar maiúsculas/minúsculas); fica como digitado
 *     (o desktop forçava maiúsculas);
 *   - data de cadastro = hoje na inclusão (não muda depois);
 *   - grupo usado em serviços, transações ou regras "por grupos de serviços" não é excluído (o desktop não conferia).
 * As regras quebradas viram ErroGrupoServico com o tipo do problema.
 */

const TAMANHO_NOME = 50;
const PRINCIPAL = () => bancoEmpresa.banco('principal');

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroGrupoServico extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

/*
 * Onde o grupo é usado (uma consulta por tabela para todos os códigos; tabela que o cliente não tem é ignorada).
 * Nas regras do desktop o item aponta para o grupo quando a regra está "por grupos de serviços" (SUBAPLIC_SERV = 'G');
 * o filtro do tipo do item é o mesmo das telas de regra do desktop (VENDAS/CadRegra*.pas).
 */
const regra = (nome, banco, itens, regras, filtroItem) => ({
	nome: `regra(s) de ${nome}`,
	sql: `SELECT I.COD_ITEM codigo, COUNT(DISTINCT I.REGRA) qtd FROM ${banco}.${itens} I JOIN ${banco}.${regras} R ON R.CODIGO = I.REGRA
		WHERE R.SUBAPLIC_SERV = 'G'${filtroItem} AND I.COD_ITEM IN (:codigos) GROUP BY I.COD_ITEM`,
});
const USOS = () => [
	{ nome: 'serviço(s)', sql: 'SELECT GRUPO codigo, COUNT(*) qtd FROM cad_serv WHERE GRUPO IN (:codigos) GROUP BY GRUPO' },
	{ nome: 'transação(ões)', sql: `SELECT GRUPO_SERVICO codigo, COUNT(DISTINCT FILIAL, TRANSACAO) qtd FROM ${PRINCIPAL()}.transacoes_grupos_servico WHERE GRUPO_SERVICO IN (:codigos) GROUP BY GRUPO_SERVICO` },
	regra('CFOP', bancoEmpresa.banco('publico'), 'itens_regra_cfop', 'regras_cfop', " AND I.PROD_SERV = 'S'"),
	regra('COFINS', bancoEmpresa.banco('publico'), 'itens_regra_cofins', 'regras_cofins', " AND I.PROD_SERV = 'S'"),
	regra('ISSQN', bancoEmpresa.banco('publico'), 'itens_regra_issqn', 'regras_issqn', ''),
	regra('contribuição previdenciária', bancoEmpresa.banco('publico'), 'itens_regra_contribprev', 'regras_contribprev', " AND I.TIPO = 'S'"),
	regra('comissão', PRINCIPAL(), 'itens_regra_comis', 'regras_comis', " AND I.TIPO = 'S'"),
	regra('liberação de venda', PRINCIPAL(), 'itens_regra_liberacao', 'regras_liberacao', " AND I.TIPO = 'S'"),
	// SAX Web: serviço ainda sem cadastro em cotações e categoria de compra da avaliação de fornecedores
	{ nome: 'item(ns) sem cadastro em cotações', sql: `SELECT GRUPO codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.cotacao_item_sem_cadastro WHERE TIPO = 'S' AND GRUPO IN (:codigos) GROUP BY GRUPO` },
	{ nome: 'categoria(s) da avaliação de fornecedores', sql: `SELECT GRUPO codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.fornecedor_avaliacao_categoria_grupo WHERE TIPO = 'S' AND GRUPO IN (:codigos) GROUP BY GRUPO` },
];
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];

const QTD_SERVICOS = () => Sequelize.literal(filtros.SERVICOS);
const ORDENACOES = { codigo: 'codigo', nome: 'nome', servicos: QTD_SERVICOS() };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const nome = String(corpo.nome ?? '').trim();
	const problemas = [];
	if (!nome) problemas.push('Informe o nome.');
	else if (nome.length > TAMANHO_NOME) problemas.push(`O nome deve ter até ${TAMANHO_NOME} caracteres.`);
	return { dados: { nome }, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroGrupoServico('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.nome) {
		const [repetido] = await consultar(
			'SELECT CODIGO codigo FROM cad_sgru WHERE UPPER(TRIM(NOME)) = UPPER(:nome) AND CODIGO <> :codigo LIMIT 1',
			{ nome: dados.nome, codigo: codigoAtual || 0 });
		if (repetido) problemas.push(`Já existe o grupo "${dados.nome}" (código ${repetido.codigo}).`);
	}
	if (problemas.length) throw new ErroGrupoServico('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Registro no formato da tela e do log (código codificado, data AAAA-MM-DD, quantidade de serviços). */
async function ler(codigo) {
	const [linha] = await consultar(`SELECT g.CODIGO codigo, g.NOME nome, IF(g.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(g.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro,
		(SELECT COUNT(*) FROM cad_serv s WHERE s.GRUPO = g.CODIGO) qtd_servicos FROM cad_sgru g WHERE g.CODIGO = :codigo`, { codigo });
	return linha ? { ...linha, codigo: helper.verificarCodificarPk(linha.codigo), qtd_servicos: Number(linha.qtd_servicos) || 0 } : null;
}

async function lerOuFalhar(codigo) {
	const grupo = await ler(codigo);
	if (!grupo) throw new ErroGrupoServico('nao_encontrado', `Grupo de serviços ${codigo} não encontrado.`);
	return grupo;
}

/** Listagem: busca (palavras do nome ou código), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido }) {
	const where = [];
	const texto = String(q.texto || '').trim();
	if (texto) {
		// Como o desktop: todas as palavras no nome, ou o código
		const palavras = texto.split(/\s+/).map((p) => ({ nome: { [Op.like]: `%${p}%` } }));
		const busca = [{ [Op.and]: palavras }];
		if (/^\d+$/.test(texto)) busca.push({ codigo: codigoReal(texto) });
		where.push({ [Op.or]: busca });
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => publico.escape(v))) });
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroGrupoServico('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (q.somente_total === '1') return { total: await GrupoServico.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, extras),
		attributes: { include: [[QTD_SERVICOS(), 'qtd_servicos'], ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] },
	};
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	if (limite > 0) {
		consulta.limit = limite;
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [total, data] = await Promise.all([GrupoServico.count({ where: condicao }), GrupoServico.findAll(consulta)]);
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['nome', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [['nome', 'ASC'], ['codigo', 'ASC']];
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const grupo = await GrupoServico.create({ ...dados, data_cadastro: hoje() });
	return ler(codigoReal(grupo.codigo));
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await GrupoServico.update(dados, { where: { codigo } });
	return { antes, depois: await ler(codigo) };
}

/** Usos de cada grupo: Map código → ['3 serviço(s)', ...]. */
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
 * Exclui os grupos informados, tudo ou nada: se algum não existir ou estiver em uso, nenhum é excluído.
 * Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroGrupoServico('invalido', 'Informe os grupos a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroGrupoServico('nao_encontrado', `Grupo(s) de serviços não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros
			.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, nome: r.nome, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroGrupoServico('em_uso', `Nenhum grupo foi excluído. Em uso: ${lista}.`, { bloqueados });
	}

	await GrupoServico.destroy({ where: { codigo: { [Op.in]: codigos } } });
	return registros;
}

module.exports = { TAMANHO_NOME, ErroGrupoServico, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir };
