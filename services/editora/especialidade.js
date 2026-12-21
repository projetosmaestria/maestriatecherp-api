const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/editora/especialidade_filtros');

/*
 * Editora > Cadastro > Especialidades (SAX desktop: EDITORA/View/untEspecialidades.pas, Model/claEspecialidades.pas e
 * Controller/conEspecialidades.pas): regras do cadastro, sem HTTP. Tabela publico.especialidades (ID, DESCRICAO e
 * ESPECIFICACAO, até 50 caracteres cada). Clientes (cliente_especialidade) e produtos (produto_especialidade) apontam
 * para ela com chave estrangeira.
 *   - descrição e especificação obrigatórias, como o desktop ("Descrição Nula!" / "Especificação Nula!"), até 50
 *     caracteres, sem espaços nas pontas e como o usuário digitou;
 *   - a mesma descrição com a mesma especificação não se repete (sem diferenciar maiúsculas de minúsculas; o desktop
 *     não conferia);
 *   - especialidade de algum cliente ou produto não é excluída (o banco também barra pela chave estrangeira).
 * As regras quebradas viram ErroEspecialidade com o tipo do problema.
 */

const TAMANHO = 50;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroEspecialidade extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const SELECT_BASE = `e.ID codigo, e.DESCRICAO descricao, e.ESPECIFICACAO especificacao,
	${filtros.CLIENTES} qtd_clientes, ${filtros.PRODUTOS} qtd_produtos`;

const ORDENACOES = {
	descricao: 'e.DESCRICAO',
	especificacao: 'e.ESPECIFICACAO',
	codigo: 'e.ID',
	clientes: 'qtd_clientes',
	produtos: 'qtd_produtos',
};

function formatar(l) {
	return {
		codigo: helper.verificarCodificarPk(l.codigo),
		descricao: String(l.descricao || '').trim(),
		especificacao: String(l.especificacao || '').trim(),
		qtd_clientes: Number(l.qtd_clientes) || 0,
		qtd_produtos: Number(l.qtd_produtos) || 0,
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const c = corpo || {};
	const descricao = String(c.descricao ?? '').trim();
	const especificacao = String(c.especificacao ?? '').trim();
	if (!descricao) problemas.push('Informe a descrição da especialidade.');
	else if (descricao.length > TAMANHO) problemas.push(`A descrição pode ter até ${TAMANHO} caracteres (tem ${descricao.length}).`);
	if (!especificacao) problemas.push('Informe a especificação da especialidade.');
	else if (especificacao.length > TAMANHO) problemas.push(`A especificação pode ter até ${TAMANHO} caracteres (tem ${especificacao.length}).`);
	return { dados: { descricao, especificacao }, problemas };
}

/** Especialidade com a mesma descrição e especificação (sem diferenciar maiúsculas), fora a própria; null se não houver. */
async function repetida({ descricao, especificacao }, codigoAtual = 0) {
	const [linha] = await consultar(`SELECT ID codigo, DESCRICAO descricao, ESPECIFICACAO especificacao FROM especialidades
		WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND UPPER(TRIM(IFNULL(ESPECIFICACAO, ''))) = UPPER(:especificacao) AND ID <> :codigo
		ORDER BY ID LIMIT 1`, { descricao, especificacao: especificacao || '', codigo: codigoAtual || 0 });
	return linha ? formatar(linha) : null;
}

const descrever = (e) => `${e.descricao}${e.especificacao ? ` - ${e.especificacao}` : ''}`;
const mensagemRepetida = (e) => `Já existe a especialidade "${descrever(e)}" (código ${e.codigo}) com essa descrição e especificação.`;

/** Valida tudo e devolve os dados para gravar, ou lança ErroEspecialidade('invalido') com a lista completa. */
async function validar(corpo, { codigoAtual = 0 } = {}) {
	const { dados, problemas } = lerDados(corpo);
	if (!problemas.length) {
		const r = await repetida(dados, codigoAtual);
		if (r) problemas.push(mensagemRepetida(r));
	}
	if (problemas.length) throw new ErroEspecialidade('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

async function ler(codigo) {
	const [linha] = await consultar(`SELECT ${SELECT_BASE} FROM especialidades e WHERE e.ID = :codigo`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo) {
	const registro = await ler(codigo);
	if (!registro) throw new ErroEspecialidade('nao_encontrado', `Especialidade ${codigo} não encontrada.`);
	return registro;
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, e.DESCRICAO ASC, e.ID ASC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, e.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'e.DESCRICAO ASC, e.ESPECIFICACAO ASC, e.ID ASC';
}

/**
 * Listagem: busca (descrição, especificação ou código), uso (com/sem clientes ou produtos), filtro avançado, colunas
 * escolhidas, ordem e página. Também serve de lista para as telas de clientes e produtos.
 */
async function listar(q, { permitido }) {
	const where = ['e.ID > 0'];
	const repl = {};
	if (q.uso === 'com') where.push(`(${filtros.CLIENTES} > 0 OR ${filtros.PRODUTOS} > 0)`);
	if (q.uso === 'sem') where.push(`(${filtros.CLIENTES} = 0 AND ${filtros.PRODUTOS} = 0)`);
	const texto = String(q.texto || '').trim();
	if (texto) {
		const busca = ['e.DESCRICAO LIKE :texto_busca', 'e.ESPECIFICACAO LIKE :texto_busca'];
		repl.texto_busca = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		if (/^\d+$/.test(texto)) {
			busca.push('e.ID = :codigo_busca');
			repl.codigo_busca = codigoReal(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroEspecialidade('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM especialidades e WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM especialidades e WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const [id] = await publico.query('INSERT INTO especialidades (DESCRICAO, ESPECIFICACAO) VALUES (:descricao, :especificacao)',
		{ replacements: dados, type: QueryTypes.INSERT });
	return lerOuFalhar(Number(id) || 0);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, { codigoAtual: codigo });
	await publico.query('UPDATE especialidades SET DESCRICAO = :descricao, ESPECIFICACAO = :especificacao WHERE ID = :codigo',
		{ replacements: { ...dados, codigo } });
	return { antes, depois: await ler(codigo) };
}

const contagem = (n, um, varios) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

/**
 * Exclui as especialidades informadas, tudo ou nada: se alguma não existir ou for usada por clientes ou produtos,
 * nenhuma é excluída. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroEspecialidade('invalido', 'Informe as especialidades a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroEspecialidade('nao_encontrado', `Especialidade(s) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const bloqueados = registros
		.filter((r) => r.qtd_clientes > 0 || r.qtd_produtos > 0)
		.map((r) => ({
			codigo: r.codigo,
			nome: descrever(r),
			usos: [
				...(r.qtd_clientes ? [contagem(r.qtd_clientes, 'cliente', 'clientes')] : []),
				...(r.qtd_produtos ? [contagem(r.qtd_produtos, 'produto', 'produtos')] : []),
			],
		}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(' e ')}`).join('; ');
		throw new ErroEspecialidade('em_uso', `Nenhuma especialidade foi excluída. Em uso: ${lista}. Tire a especialidade desses clientes e produtos no cadastro deles antes de excluir.`, { bloqueados });
	}

	await publico.query('DELETE FROM especialidades WHERE ID IN (:codigos)', { replacements: { codigos } });
	return registros;
}

module.exports = { TAMANHO, ErroEspecialidade, lerDados, validar, repetida, ler: lerOuFalhar, listar, incluir, alterar, excluir, descrever };
