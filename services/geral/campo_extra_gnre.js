const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const CampoExtraGnre = require('../../models/geral/campo_extra_gnre');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/campo_extra_gnre_filtros');
const { UFS } = require('../../controllers/geral/tabela_uf_gnre_filtros');

/*
 * Tributações > Campos extras GNRe (SAX desktop: _Shared/forms_consulta/uFrmConsultaCampoExtraGNRe.pas,
 * uFrmCadastroCampoExtraGNRe.pas e entidade/uCampoExtraGNRe.pas): regras do cadastro, sem HTTP.
 *   - UF (uma das 27) e tipo (um dos 5 do desktop) obrigatórios; receita e código (até 10) e descrição
 *     (até 200) obrigatórios, em maiúsculas (o desktop gravava vazios);
 *   - o mesmo código não se repete na mesma UF e receita;
 *   - campo extra usado em documentos GNRe não é excluído: a chave estrangeira de documentos_gnre é
 *     ON DELETE CASCADE, e no desktop a exclusão apagava os documentos sem avisar;
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroCampoExtraGnre com o tipo do problema.
 */

const TAMANHO_CODIGO = 10;
const TAMANHO_DESCRICAO = 200;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroCampoExtraGnre extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de campos extras GNRe. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const ORDENACOES = ['codigo', 'uf', 'receita', 'codigo_gnre', 'descricao', 'tipo'];

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);

// Tabelas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const [campos, documentos] = await Promise.all([consultar("SHOW TABLES LIKE 'campoextra_gnre'"), consultar("SHOW TABLES LIKE 'documentos_gnre'")]);
		cache.existe = campos.length > 0;
		cache.documentos = documentos.length > 0;
		cache.pronta = true;
	}
	if (!cache.existe) throw new ErroCampoExtraGnre('sem_tabela', SEM_TABELA);
	return cache;
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const maiusculo = (campo) => String(corpo[campo] ?? '').trim().toUpperCase();
	const dados = {
		uf: maiusculo('uf'),
		receita: maiusculo('receita'),
		codigo_gnre: maiusculo('codigo_gnre'),
		descricao: maiusculo('descricao'),
		tipo: maiusculo('tipo'),
	};
	const problemas = [];
	if (!UFS.includes(dados.uf)) problemas.push('Escolha a UF.');
	for (const [campo, rotulo, artigo] of [['receita', 'receita', 'a'], ['codigo_gnre', 'código do campo', 'o']]) {
		if (!dados[campo]) problemas.push(`Informe ${artigo} ${rotulo}.`);
		else if (dados[campo].length > TAMANHO_CODIGO) problemas.push(`${artigo.toUpperCase()} ${rotulo} deve ter até ${TAMANHO_CODIGO} caracteres.`);
	}
	if (!dados.descricao) problemas.push('Informe a descrição.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	if (!filtros.TIPOS[dados.tipo]) problemas.push('Escolha o tipo do campo extra.');
	return { dados, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroCampoExtraGnre('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (!problemas.length) {
		const [repetido] = await consultar(`SELECT ID codigo FROM campoextra_gnre
			WHERE UF = :uf AND UPPER(TRIM(RECEITA)) = :receita AND UPPER(TRIM(CODIGO)) = :codigo AND ID <> :atual LIMIT 1`,
			{ uf: dados.uf, receita: dados.receita, codigo: dados.codigo_gnre, atual: codigoAtual || 0 });
		if (repetido) problemas.push(`Já existe o campo extra ${dados.codigo_gnre} da receita ${dados.receita} em ${dados.uf} (código interno ${helper.verificarCodificarPk(repetido.codigo)}).`);
	}
	if (problemas.length) throw new ErroCampoExtraGnre('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Registro no formato da tela e do log (código codificado e o nome do tipo). */
async function ler(codigo) {
	await estrutura();
	const [linha] = await consultar(`SELECT ID codigo, UF uf, IFNULL(RECEITA, '') receita, IFNULL(CODIGO, '') codigo_gnre, DESCRICAO descricao,
		IFNULL(TIPO_CAMPOEXTRA, '') tipo FROM campoextra_gnre WHERE ID = :codigo`, { codigo });
	return linha ? { ...linha, codigo: helper.verificarCodificarPk(linha.codigo), tipo_nome: filtros.TIPOS[linha.tipo] || '' } : null;
}

async function lerOuFalhar(codigo) {
	const campo = await ler(codigo);
	if (!campo) throw new ErroCampoExtraGnre('nao_encontrado', `Campo extra GNRe ${codigo} não encontrado.`);
	return campo;
}

/** Listagem: UF, tipo, busca (palavras na descrição, código ou receita), filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	const { documentos } = await estrutura();
	const where = [];
	if (UFS.includes(String(q.uf || '').toUpperCase())) where.push({ uf: String(q.uf).toUpperCase() });
	if (filtros.TIPOS[q.tipo]) where.push({ tipo: q.tipo });
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		// Como o desktop: descrição, código ou receita (todas as palavras); ou o código interno
		const campos = ['descricao', 'codigo_gnre', 'receita'];
		const busca = [{ [Op.and]: palavras.map((p) => ({ [Op.or]: campos.map((c) => ({ [c]: { [Op.like]: `%${p}%` } })) })) }];
		if (palavras.length === 1 && /^\d+$/.test(palavras[0])) busca.push({ codigo: codigoReal(palavras[0]) });
		where.push({ [Op.or]: busca });
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => principal.escape(v))) });
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroCampoExtraGnre('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (q.somente_total === '1') return { total: await CampoExtraGnre.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	if (!documentos) catalogo.documentos.sql = '0';
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, extras),
		attributes: { include: [[Sequelize.literal(filtros.casoTipo), 'tipo_nome'], ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] },
	};
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	if (limite > 0) {
		consulta.limit = limite;
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [total, data] = await Promise.all([CampoExtraGnre.count({ where: condicao }), CampoExtraGnre.findAll(consulta)]);
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES.includes(pedida.campo)) return [[pedida.campo, direcao], ['codigo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['uf', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [['uf', 'ASC'], ['receita', 'ASC'], ['codigo_gnre', 'ASC'], ['codigo', 'ASC']];
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const campo = await CampoExtraGnre.create(dados);
	return ler(codigoReal(campo.codigo));
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await CampoExtraGnre.update(dados, { where: { codigo } });
	return { antes, depois: await ler(codigo) };
}

/** Documentos GNRe de cada campo extra: Map código -> quantidade (banco sem a tabela não tem uso). */
async function usos(codigos) {
	const { documentos } = await estrutura();
	if (!documentos) return new Map();
	const linhas = await consultar(`SELECT CAMPOEXTRA_GNRE_ID codigo, COUNT(*) qtd FROM documentos_gnre
		WHERE CAMPOEXTRA_GNRE_ID IN (:codigos) GROUP BY CAMPOEXTRA_GNRE_ID`, { codigos });
	return new Map(linhas.map((l) => [Number(l.codigo), Number(l.qtd)]));
}

/**
 * Exclui os campos extras informados, tudo ou nada: se algum não existir ou estiver em documentos GNRe,
 * nenhum é excluído (a exclusão em cascata do banco apagaria os documentos). Devolve os registros (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroCampoExtraGnre('invalido', 'Informe os campos extras a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroCampoExtraGnre('nao_encontrado', `Campo(s) extra(s) GNRe não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, descricao: `${r.uf} ${r.receita}/${r.codigo_gnre} - ${r.descricao}`, usos: [`${emUso.get(codigoReal(r.codigo)).toLocaleString('pt-BR')} documento(s) GNRe`] }));
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroCampoExtraGnre('em_uso', `Nenhum campo extra foi excluído. Em uso: ${lista}.`, { bloqueados });
	}

	try {
		await CampoExtraGnre.destroy({ where: { codigo: { [Op.in]: codigos } } });
	} catch (erro) {
		if (['ER_ROW_IS_REFERENCED_2', 'ER_ROW_IS_REFERENCED'].includes(codigoDoErro(erro))) {
			throw new ErroCampoExtraGnre('em_uso', 'Nenhum campo extra foi excluído: ele ainda é usado em outro cadastro.');
		}
		throw erro;
	}
	return registros;
}

module.exports = { ErroCampoExtraGnre, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir };
