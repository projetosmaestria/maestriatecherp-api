const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/financeiro/cartao_bandeira_filtros');

/*
 * Financeiro > Cadastros > Redes e bandeiras de cartão (SAX desktop: FINANCEIRO/forms_cadastro/
 * uFrmCadastroBandeiraCartao.pas e objetos/uCartaoBandeiraUtils.pas): regras do cadastro, sem HTTP.
 *   - redes (adquirentes) em financeiro.ct_cartao_rede: nome obrigatório, até 30 caracteres, sem repetir;
 *   - bandeiras em financeiro.ct_cartao_bandeira, por rede e tipo (01 Débito, 02 Crédito, 03 Voucher, 06 PIX/QR Code):
 *     REDE_ID = 0 é a bandeira "sem rede" (o cartão é ligado só pela bandeira) — por isso não há chave estrangeira;
 *     nome obrigatório, até 40 caracteres, sem repetir na mesma rede e tipo (o desktop ignorava a repetição em silêncio);
 *   - os textos ficam como o usuário digitou (o desktop forçava maiúsculas na bandeira; o banco não diferencia
 *     maiúsculas na unicidade nem a escolha automática do cartão pela bandeira);
 *   - a bandeira é usada em financeiro.ct_cartao.BANDEIRA_ID (cartões das contas movimento): com cartão vinculado não
 *     é excluída; rede com bandeiras também não (o desktop não alterava bandeira nem alterava/excluía rede);
 *   - banco sem as tabelas (script do desktop ainda não aplicado) responde com aviso claro, sem criar as tabelas
 *     (o suporte roda scripts_banco/script_cartao_bandeiras.sql).
 * As regras quebradas viram ErroBandeira com o tipo do problema.
 */

class ErroBandeira extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa ainda não tem o cadastro de redes e bandeiras de cartão. Peça ao suporte para rodar o script de atualização do banco (script_cartao_bandeiras.sql) e tente de novo.';
const { TIPOS } = filtros;
const TAMANHO = { rede: 30, bandeira: 40 };
// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = { codigo: 'b.ID', nome: 'b.NOME', rede: 'r.NOME', tipo: 'b.TIPO' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements, type) => financeiro.query(sql, { replacements, type });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const quantos = (n, um, varios) => `${Number(n).toLocaleString('pt-BR')} ${Number(n) === 1 ? um : varios}`;

// Tabelas e coluna que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const [rede, bandeira, vinculo] = await Promise.all([
			consultar("SHOW TABLES LIKE 'ct_cartao_rede'"),
			consultar("SHOW TABLES LIKE 'ct_cartao_bandeira'"),
			consultar("SHOW COLUMNS FROM ct_cartao LIKE 'BANDEIRA_ID'").catch(() => []),
		]);
		cache.tabelas = rede.length > 0 && bandeira.length > 0;
		cache.vinculo = vinculo.length > 0;
		// Só guarda quando as tabelas existem: depois do script, a tela passa a funcionar sem reiniciar a API
		cache.pronta = cache.tabelas;
	}
	if (!cache.tabelas) throw new ErroBandeira('sem_tabela', SEM_TABELA, { sem_tabela: true });
	return cache;
}

const cartoesSql = (cache) => (cache.vinculo ? filtros.CARTOES : '0');

const CAMPOS_BANDEIRA = (cache) => `b.ID codigo, b.REDE_ID rede_id, IFNULL(r.NOME, '') rede, b.TIPO tipo, b.NOME nome, ${cartoesSql(cache)} cartoes`;
const DE_BANDEIRA = 'FROM ct_cartao_bandeira b LEFT JOIN ct_cartao_rede r ON r.ID = b.REDE_ID';
const formatarBandeira = (l) => ({
	...l,
	codigo: helper.verificarCodificarPk(l.codigo),
	rede_id: Number(l.rede_id) ? helper.verificarCodificarPk(l.rede_id) : 0,
	tipo_descricao: TIPOS[l.tipo] || l.tipo,
	cartoes: Number(l.cartoes) || 0,
});

// ----------------------------------------------------------------------------------------------- bandeiras

/** Lê e confere o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo = {}) {
	const dados = {
		rede_id: codigoReal(corpo.rede_id),
		tipo: String(corpo.tipo ?? '').trim(),
		nome: String(corpo.nome ?? '').trim().replace(/\s+/g, ' '),
	};
	const problemas = [];
	if (!TIPOS[dados.tipo]) problemas.push('Escolha o tipo da bandeira (Débito, Crédito, Voucher ou PIX/QR Code).');
	if (!dados.nome) problemas.push('Informe o nome da bandeira.');
	else if (dados.nome.length > TAMANHO.bandeira) problemas.push(`O nome da bandeira deve ter até ${TAMANHO.bandeira} caracteres.`);
	return { dados, problemas };
}

/** Valida tudo (rede existente e repetição) e devolve os dados, ou lança ErroBandeira('invalido') com a lista. */
async function validar(corpo, codigoAtual = 0) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	let rede = null;
	if (dados.rede_id > 0) {
		[rede] = await consultar('SELECT ID, NOME FROM ct_cartao_rede WHERE ID = :rede', { rede: dados.rede_id });
		if (!rede) problemas.push('A rede escolhida não existe mais. Escolha outra ou "(sem rede)".');
	}
	if (!problemas.length) {
		const [repetida] = await consultar(`SELECT ID codigo FROM ct_cartao_bandeira
			WHERE REDE_ID = :rede AND TIPO = :tipo AND UPPER(TRIM(NOME)) = UPPER(:nome) AND ID <> :codigo LIMIT 1`,
		{ rede: dados.rede_id, tipo: dados.tipo, nome: dados.nome, codigo: codigoAtual });
		if (repetida) problemas.push(mensagemRepetida(dados, rede, repetida.codigo));
	}
	if (problemas.length) throw new ErroBandeira('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

function mensagemRepetida(dados, rede, codigo) {
	const onde = rede ? `na rede ${rede.NOME}` : 'sem rede';
	const cod = codigo ? ` (código ${helper.verificarCodificarPk(codigo)})` : '';
	return `Já existe a bandeira "${dados.nome}" de ${TIPOS[dados.tipo]} ${onde}${cod}.`;
}

async function ler(codigo) {
	const cache = await estrutura();
	const [linha] = await consultar(`SELECT ${CAMPOS_BANDEIRA(cache)} ${DE_BANDEIRA} WHERE b.ID = :codigo`, { codigo });
	return linha ? formatarBandeira(linha) : null;
}

async function lerOuFalhar(codigo) {
	const bandeira = await ler(codigo);
	if (!bandeira) throw new ErroBandeira('nao_encontrado', `Bandeira ${codigo} não encontrada.`);
	return bandeira;
}

/** Condição da busca rápida: todas as palavras no nome da bandeira ou da rede, ou o código. */
function condicaoTexto(texto, repl) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		return `(b.NOME LIKE :p${i} OR IFNULL(r.NOME, '') LIKE :p${i})`;
	});
	let condicao = `(${partes.join(' AND ')})`;
	if (palavras.length === 1 && /^\d+$/.test(palavras[0])) {
		repl.codigoTexto = codigoReal(palavras[0]);
		condicao = `(${condicao} OR b.ID = :codigoTexto)`;
	}
	return condicao;
}

/** Listagem: busca, rede ('' todas, 0 sem rede, código), tipo, filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	const cache = await estrutura();
	const where = [];
	const repl = {};
	const texto = condicaoTexto(q.texto, repl);
	if (texto) where.push(texto);
	if (q.rede !== undefined && String(q.rede) !== '') {
		repl.rede = String(q.rede) === '0' ? 0 : codigoReal(q.rede);
		where.push('b.REDE_ID = :rede');
	}
	if (TIPOS[q.tipo]) { where.push('b.TIPO = :tipo'); repl.tipo = q.tipo; }
	if (q.avancado) {
		try {
			const campos = filtros.campos();
			campos.cartoes.sql = cartoesSql(cache);
			const compilado = compilar(q.avancado, campos, { permitido });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => financeiro.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroBandeira('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total ${DE_BANDEIRA} ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_BANDEIRA(cache)}${selectExtras} ${DE_BANDEIRA} ${condicao}
		ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total: Number(total), data: linhas.map(formatarBandeira) };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && pedida.campo === 'cartoes') return `cartoes ${direcao}, b.NOME ASC`;
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, b.NOME ASC, b.TIPO ASC, b.ID ASC`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, b.NOME ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: pelo nome e pelo tipo
	return 'b.NOME ASC, b.TIPO ASC, IFNULL(r.NOME, \'\') ASC, b.ID ASC';
}

/** Repetição que passou pela validação (gravação simultânea): o índice único do banco barra. */
function tratarDuplicada(erro, dados) {
	if (codigoDoErro(erro) === 'ER_DUP_ENTRY') {
		const mensagem = mensagemRepetida(dados, dados.rede_id ? { NOME: 'escolhida' } : null);
		return new ErroBandeira('invalido', mensagem, { erros: [mensagem] });
	}
	return erro;
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	try {
		const [codigo] = await executar('INSERT INTO ct_cartao_bandeira (REDE_ID, TIPO, NOME) VALUES (:rede_id, :tipo, :nome)', dados, QueryTypes.INSERT);
		return lerOuFalhar(codigo);
	} catch (erro) {
		throw tratarDuplicada(erro, dados);
	}
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	try {
		await executar('UPDATE ct_cartao_bandeira SET REDE_ID = :rede_id, TIPO = :tipo, NOME = :nome WHERE ID = :codigo', { ...dados, codigo }, QueryTypes.UPDATE);
	} catch (erro) {
		throw tratarDuplicada(erro, dados);
	}
	return { antes, depois: await lerOuFalhar(codigo) };
}

/**
 * Exclui as bandeiras informadas, tudo ou nada: se alguma não existir ou estiver em cartões das contas
 * movimento, nenhuma é excluída. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroBandeira('invalido', 'Informe as bandeiras a excluir.');
	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroBandeira('nao_encontrado', `Bandeira(s) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.cartoes > 0)
		.map((r) => ({ codigo: r.codigo, nome: `${r.nome} (${r.tipo_descricao}${r.rede ? ` · ${r.rede}` : ''})`, usos: [quantos(r.cartoes, 'cartão das contas movimento', 'cartões das contas movimento')] }));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}, cód. ${b.codigo}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroBandeira('em_uso', `Nenhuma bandeira foi excluída. Em uso: ${lista}. Troque a bandeira desses cartões na conta movimento antes de excluir.`, { bloqueados });
	}
	await executar('DELETE FROM ct_cartao_bandeira WHERE ID IN (:codigos)', { codigos }, QueryTypes.DELETE);
	return registros;
}

// --------------------------------------------------------------------------------------------------- redes

const formatarRede = (l) => ({ codigo: helper.verificarCodificarPk(l.codigo), nome: l.nome, bandeiras: Number(l.bandeiras) || 0 });

async function lerRede(codigo) {
	await estrutura();
	const [linha] = await consultar(`SELECT r.ID codigo, r.NOME nome, (SELECT COUNT(*) FROM ct_cartao_bandeira b WHERE b.REDE_ID = r.ID) bandeiras
		FROM ct_cartao_rede r WHERE r.ID = :codigo`, { codigo });
	if (!linha) throw new ErroBandeira('nao_encontrado', `Rede ${codigo} não encontrada.`);
	return formatarRede(linha);
}

/** Redes em ordem alfabética, com a quantidade de bandeiras (e as bandeiras sem rede à parte). */
async function listarRedes() {
	await estrutura();
	const [redes, [semRede]] = await Promise.all([
		consultar(`SELECT r.ID codigo, r.NOME nome, (SELECT COUNT(*) FROM ct_cartao_bandeira b WHERE b.REDE_ID = r.ID) bandeiras
			FROM ct_cartao_rede r ORDER BY r.NOME`),
		consultar('SELECT COUNT(*) qtd FROM ct_cartao_bandeira WHERE REDE_ID = 0'),
	]);
	return { data: redes.map(formatarRede), sem_rede: Number(semRede.qtd) || 0 };
}

async function validarRede(corpo, codigoAtual = 0) {
	await estrutura();
	const nome = String((corpo || {}).nome ?? '').trim().replace(/\s+/g, ' ');
	const problemas = [];
	if (!nome) problemas.push('Informe o nome da rede.');
	else if (nome.length > TAMANHO.rede) problemas.push(`O nome da rede deve ter até ${TAMANHO.rede} caracteres.`);
	if (!problemas.length) {
		const [repetida] = await consultar('SELECT ID codigo FROM ct_cartao_rede WHERE UPPER(TRIM(NOME)) = UPPER(:nome) AND ID <> :codigo LIMIT 1', { nome, codigo: codigoAtual });
		if (repetida) problemas.push(`Já existe a rede "${nome}" (código ${helper.verificarCodificarPk(repetida.codigo)}).`);
	}
	if (problemas.length) throw new ErroBandeira('invalido', problemas.join(' '), { erros: problemas });
	return { nome };
}

function tratarRedeDuplicada(erro, dados) {
	if (codigoDoErro(erro) === 'ER_DUP_ENTRY') {
		const mensagem = `Já existe a rede "${dados.nome}".`;
		return new ErroBandeira('invalido', mensagem, { erros: [mensagem] });
	}
	return erro;
}

async function incluirRede(corpo) {
	const dados = await validarRede(corpo);
	try {
		const [codigo] = await executar('INSERT INTO ct_cartao_rede (NOME) VALUES (:nome)', dados, QueryTypes.INSERT);
		return lerRede(codigo);
	} catch (erro) {
		throw tratarRedeDuplicada(erro, dados);
	}
}

/** Renomeia a rede. Devolve { antes, depois } para o log. */
async function alterarRede(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerRede(codigo);
	const dados = await validarRede(corpo, codigo);
	try {
		await executar('UPDATE ct_cartao_rede SET NOME = :nome WHERE ID = :codigo', { ...dados, codigo }, QueryTypes.UPDATE);
	} catch (erro) {
		throw tratarRedeDuplicada(erro, dados);
	}
	return { antes, depois: await lerRede(codigo) };
}

/** Exclui a rede sem bandeiras (com bandeiras: 409). Devolve o registro excluído (para o log). */
async function excluirRede(id) {
	const codigo = codigoReal(id);
	if (!codigo) throw new ErroBandeira('invalido', 'Informe a rede a excluir.');
	const rede = await lerRede(codigo);
	if (rede.bandeiras > 0) {
		throw new ErroBandeira('em_uso', `A rede ${rede.nome} não foi excluída: ela tem ${quantos(rede.bandeiras, 'bandeira', 'bandeiras')}. Exclua ou troque a rede dessas bandeiras antes.`,
			{ bloqueados: [{ codigo: rede.codigo, nome: rede.nome, usos: [quantos(rede.bandeiras, 'bandeira', 'bandeiras')] }] });
	}
	await executar('DELETE FROM ct_cartao_rede WHERE ID = :codigo', { codigo }, QueryTypes.DELETE);
	return rede;
}

module.exports = {
	ErroBandeira, TIPOS, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, excluir,
	listarRedes, lerRede, incluirRede, alterarRede, excluirRede,
};
