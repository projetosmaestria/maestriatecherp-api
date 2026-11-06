const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/ramo_filtros');

/*
 * Imobiliária > Cadastros > Ramos de atividade (SAX desktop: _Shared/forms_cadastro/u_cadastroRamo.pas,
 * forms_consulta/u_consultaRamo.pas e data_module/u_dm_ramos.pas): regras do cadastro, sem HTTP.
 * Tabela principal.ramos; o cliente aponta para o ramo em publico.cad_clie.LIG_ID_RAMO (0 = sem ramo, sem chave
 * estrangeira).
 *   - descrição obrigatória, até 200 caracteres, sem espaços nas pontas e como o usuário digitou (o desktop força
 *     maiúsculas; o SAX Web não);
 *   - descrição única, sem diferenciar maiúsculas de minúsculas (a chave única UK_RAMOS_DESCRICAO garante no banco);
 *   - data de cadastro e de alteração na inclusão; data de alteração em cada alteração;
 *   - ramo usado por clientes não é excluído (o desktop excluía sem conferir até o commit 69822426a).
 * As regras quebradas viram ErroRamo com o tipo do problema.
 */

const TAMANHO = 200;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroRamo extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const dataSql = filtros.dataSql;
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const clientes = () => `\`${bancoEmpresa.prefixo()}_publico\`.cad_clie`;

const SELECT_BASE = () => `r.ID_RAMO codigo, r.DESCRICAO descricao, ${dataSql('r.DATA_CADASTRO')} data_cadastro,
	${dataSql('r.DATA_ALTERACAO')} data_alteracao, ${filtros.CLIENTES()} qtd_clientes`;

const ORDENACOES = {
	descricao: 'r.DESCRICAO',
	codigo: 'r.ID_RAMO',
	data_cadastro: 'r.DATA_CADASTRO',
	clientes: 'qtd_clientes',
};

function formatar(l) {
	return {
		codigo: helper.verificarCodificarPk(l.codigo),
		descricao: String(l.descricao || '').trim(),
		data_cadastro: l.data_cadastro || null,
		data_alteracao: l.data_alteracao || null,
		qtd_clientes: Number(l.qtd_clientes) || 0,
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const descricao = String((corpo || {}).descricao ?? '').trim();
	if (!descricao) problemas.push('Informe a descrição do ramo.');
	else if (descricao.length > TAMANHO) problemas.push(`A descrição pode ter até ${TAMANHO} caracteres (tem ${descricao.length}).`);
	return { dados: { descricao }, problemas };
}

/** Ramo com a mesma descrição (sem diferenciar maiúsculas), fora o próprio; null se não houver. */
async function repetido(descricao, codigoAtual = 0) {
	const [linha] = await consultar('SELECT ID_RAMO codigo, DESCRICAO descricao FROM ramos WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND ID_RAMO <> :codigo ORDER BY ID_RAMO LIMIT 1',
		{ descricao, codigo: codigoAtual || 0 });
	return linha ? { codigo: helper.verificarCodificarPk(linha.codigo), descricao: String(linha.descricao || '').trim() } : null;
}

const mensagemRepetido = (r) => `Já existe o ramo "${r.descricao}" (código ${r.codigo}) com essa descrição.`;

/** Valida tudo e devolve os dados para gravar, ou lança ErroRamo('invalido') com a lista completa. */
async function validar(corpo, { codigoAtual = 0 } = {}) {
	const { dados, problemas } = lerDados(corpo);
	if (!problemas.length) {
		const r = await repetido(dados.descricao, codigoAtual);
		if (r) problemas.push(mensagemRepetido(r));
	}
	if (problemas.length) throw new ErroRamo('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

async function ler(codigo) {
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ramos r WHERE r.ID_RAMO = :codigo`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo) {
	const registro = await ler(codigo);
	if (!registro) throw new ErroRamo('nao_encontrado', `Ramo de atividade ${codigo} não encontrado.`);
	return registro;
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, r.DESCRICAO ASC, r.ID_RAMO ASC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, r.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'r.DESCRICAO ASC, r.ID_RAMO ASC';
}

/**
 * Listagem: busca (descrição ou código), uso (com/sem clientes), filtro avançado, colunas escolhidas, ordem e página.
 * Também serve de modal de busca para outras telas (ex.: cadastro de clientes).
 */
async function listar(q, { permitido }) {
	const where = ['1 = 1'];
	const repl = {};
	if (q.uso === 'com') where.push(`${filtros.CLIENTES()} > 0`);
	if (q.uso === 'sem') where.push(`${filtros.CLIENTES()} = 0`);
	const texto = String(q.texto || '').trim();
	if (texto) {
		const busca = ['r.DESCRICAO LIKE :texto_busca'];
		repl.texto_busca = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		if (/^\d+$/.test(texto)) {
			busca.push('r.ID_RAMO = :codigo_busca');
			repl.codigo_busca = codigoReal(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroRamo('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ramos r WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ramos r WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

/** Repetição barrada pela chave única (gravação simultânea com o desktop): mesma mensagem da validação. */
async function tratarRepetido(erro, dados, codigoAtual) {
	if (erro && (erro.original || erro).code === 'ER_DUP_ENTRY') {
		const r = await repetido(dados.descricao, codigoAtual);
		const msg = r ? mensagemRepetido(r) : 'Já existe um ramo com essa descrição.';
		throw new ErroRamo('invalido', msg, { erros: [msg] });
	}
	throw erro;
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	let codigo = 0;
	try {
		const [id] = await principal.query('INSERT INTO ramos (DESCRICAO, DATA_CADASTRO, DATA_ALTERACAO) VALUES (:descricao, :hoje, :hoje)',
			{ replacements: { ...dados, hoje: hoje() }, type: QueryTypes.INSERT });
		codigo = Number(id) || 0;
	} catch (erro) {
		await tratarRepetido(erro, dados, 0);
	}
	return lerOuFalhar(codigo);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, { codigoAtual: codigo });
	try {
		await principal.query('UPDATE ramos SET DESCRICAO = :descricao, DATA_ALTERACAO = :hoje WHERE ID_RAMO = :codigo',
			{ replacements: { ...dados, hoje: hoje(), codigo } });
	} catch (erro) {
		await tratarRepetido(erro, dados, codigo);
	}
	return { antes, depois: await ler(codigo) };
}

const descrever = (r) => `${r.codigo} - ${r.descricao}`;

/**
 * Exclui os ramos informados, tudo ou nada: se algum não existir ou for usado por clientes, nenhum é excluído.
 * Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroRamo('invalido', 'Informe os ramos de atividade a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroRamo('nao_encontrado', `Ramo(s) de atividade não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const usos = await consultar(`SELECT LIG_ID_RAMO codigo, COUNT(*) qtd FROM ${clientes()} WHERE LIG_ID_RAMO IN (:codigos) GROUP BY LIG_ID_RAMO`, { codigos });
	if (usos.length) {
		const qtd = new Map(usos.map((u) => [Number(u.codigo), Number(u.qtd)]));
		const bloqueados = registros
			.filter((r) => qtd.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, nome: r.descricao, usos: [`${qtd.get(codigoReal(r.codigo)).toLocaleString('pt-BR')} cliente(s)`] }));
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos[0]}`).join('; ');
		throw new ErroRamo('em_uso', `Nenhum ramo foi excluído. Em uso: ${lista}. Troque o ramo desses clientes no cadastro de clientes antes de excluir.`, { bloqueados });
	}

	await principal.query('DELETE FROM ramos WHERE ID_RAMO IN (:codigos)', { replacements: { codigos } });
	return registros;
}

module.exports = { TAMANHO, ErroRamo, lerDados, validar, repetido, ler: lerOuFalhar, listar, incluir, alterar, excluir, descrever };
