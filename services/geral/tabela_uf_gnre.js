const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const { UFS } = require('../../controllers/geral/tabela_uf_gnre_filtros');

/*
 * Regras das tabelas por UF da GNRe (Tributações > Produtos GNRe e Detalhamentos GNRe), sem HTTP. As duas têm
 * a mesma estrutura (ID, UF, CODIGO, DESCRICAO) e os mesmos usos, e o desktop tinha os mesmos problemas:
 *   - UF obrigatória (uma das 27); código (até 10, em maiúsculas) e descrição (até o tamanho da coluna)
 *     obrigatórios
 *     (o desktop gravava vazios);
 *   - o mesmo código não se repete na mesma UF (em UFs diferentes pode, cada estado tem a sua tabela);
 *   - registro usado em guias GNRe ou nos parâmetros GNRe por estado não é excluído (o desktop excluía: a guia
 *     ficava apontando para um registro inexistente e a chave estrangeira limpava os parâmetros sem avisar);
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroTabelaGnre com o tipo do problema.
 */

const TAMANHO_CODIGO = 10;
const ORDENACOES = ['codigo', 'uf', 'codigo_gnre', 'descricao'];

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroTabelaGnre extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);

/**
 * Cadastro de uma tabela por UF da GNRe.
 *   model: model Sequelize (codigo, uf, codigo_gnre, descricao); tabela: 'produtos_gnre';
 *   colunaUso: coluna do vínculo em gnre e parametro_gnre_padrao_estado ('PRODUTO_GNRE_ID');
 *   filtros: catálogos de controllers/geral/tabela_uf_gnre_filtros.js;
 *   nome: 'produto' (mensagens: "o produto", "os produtos"); titulo: 'Produto GNRe'; tituloPlural: 'produtos GNRe';
 *   descricaoMaiuscula: grava a descrição em maiúsculas (como a tela do desktop);
 *   tamanhoDescricao: tamanho da coluna DESCRICAO (200; 100 em receitas_gnre);
 *   feminino: concordância das mensagens ("a receita", "nenhuma foi excluída").
 */
function criarCadastroGnre({ model, tabela, colunaUso, filtros, nome, titulo, tituloPlural, descricaoMaiuscula = false, tamanhoDescricao = 200, feminino = false }) {
	const plural = `${nome}s`;
	const nomeMaiusculo = nome.charAt(0).toUpperCase() + nome.slice(1);
	// Concordância: g('o', 'a') devolve a forma do gênero do cadastro
	const g = (masculino, femininoForma) => (feminino ? femininoForma : masculino);
	const SEM_TABELA = `O banco desta empresa não tem o cadastro de ${tituloPlural}. Atualize o banco pelo MaestriaTech desktop e tente de novo.`;
	const USOS = [
		{ tabela: 'gnre', nome: 'guia(s) GNRe' },
		{ tabela: 'parametro_gnre_padrao_estado', nome: 'parâmetro(s) GNRe por estado' },
	];

	// Tabelas que mudam entre versões do banco (lidas uma vez por empresa)
	const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
	async function estrutura() {
		const cache = estruturaCache();
		if (!cache.pronta) {
			const nomes = [tabela, ...USOS.map((u) => u.tabela)];
			const existentes = await Promise.all(nomes.map((n) => consultar(`SHOW TABLES LIKE '${n}'`)));
			cache.tabelas = new Set(nomes.filter((_, i) => existentes[i].length > 0));
			cache.pronta = true;
		}
		if (!cache.tabelas.has(tabela)) throw new ErroTabelaGnre('sem_tabela', SEM_TABELA);
		return cache;
	}

	/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
	function lerDados(corpo) {
		const descricao = String(corpo.descricao ?? '').trim();
		const dados = {
			uf: String(corpo.uf ?? '').trim().toUpperCase(),
			codigo_gnre: String(corpo.codigo_gnre ?? '').trim().toUpperCase(),
			descricao: descricaoMaiuscula ? descricao.toUpperCase() : descricao,
		};
		const problemas = [];
		if (!UFS.includes(dados.uf)) problemas.push('Escolha a UF.');
		if (!dados.codigo_gnre) problemas.push(`Informe o código ${g('do', 'da')} ${nome}.`);
		else if (dados.codigo_gnre.length > TAMANHO_CODIGO) problemas.push(`O código deve ter até ${TAMANHO_CODIGO} caracteres.`);
		if (!dados.descricao) problemas.push('Informe a descrição.');
		else if (dados.descricao.length > tamanhoDescricao) problemas.push(`A descrição deve ter até ${tamanhoDescricao} caracteres.`);
		return { dados, problemas };
	}

	/** Valida tudo e devolve os dados para gravar, ou lança ErroTabelaGnre('invalido') com a lista completa. */
	async function validar(corpo, codigoAtual = null) {
		await estrutura();
		const { dados, problemas } = lerDados(corpo || {});
		if (!problemas.length) {
			const [repetido] = await consultar(`SELECT ID codigo FROM ${tabela} WHERE UF = :uf AND UPPER(TRIM(CODIGO)) = :codigo AND ID <> :atual LIMIT 1`,
				{ uf: dados.uf, codigo: dados.codigo_gnre, atual: codigoAtual || 0 });
			if (repetido) problemas.push(`Já existe ${g('o', 'a')} ${nome} ${dados.codigo_gnre} em ${dados.uf} (código interno ${helper.verificarCodificarPk(repetido.codigo)}).`);
		}
		if (problemas.length) throw new ErroTabelaGnre('invalido', problemas.join(' '), { erros: problemas });
		return dados;
	}

	/** Registro no formato da tela e do log (código codificado). */
	async function ler(codigo) {
		await estrutura();
		const [linha] = await consultar(`SELECT ID codigo, UF uf, IFNULL(CODIGO, '') codigo_gnre, DESCRICAO descricao FROM ${tabela} WHERE ID = :codigo`, { codigo });
		return linha ? { ...linha, codigo: helper.verificarCodificarPk(linha.codigo) } : null;
	}

	async function lerOuFalhar(codigo) {
		const registro = await ler(codigo);
		if (!registro) throw new ErroTabelaGnre('nao_encontrado', `${titulo} ${codigo} não ${g('encontrado', 'encontrada')}.`);
		return registro;
	}

	/** Listagem: UF, busca (palavras na descrição ou no código), filtro avançado, colunas escolhidas, ordem e página. */
	async function listar(q, { permitido }) {
		const { tabelas } = await estrutura();
		const where = [];
		if (UFS.includes(String(q.uf || '').toUpperCase())) where.push({ uf: String(q.uf).toUpperCase() });
		const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
		if (palavras.length) {
			// Como o desktop: descrição ou código (todas as palavras); ou o código interno
			const busca = [{ [Op.and]: palavras.map((p) => ({ [Op.or]: [{ descricao: { [Op.like]: `%${p}%` } }, { codigo_gnre: { [Op.like]: `%${p}%` } }] })) }];
			if (palavras.length === 1 && /^\d+$/.test(palavras[0])) busca.push({ codigo: codigoReal(palavras[0]) });
			where.push({ [Op.or]: busca });
		}
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtros.campos(), { permitido });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => principal.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) throw new ErroTabelaGnre('invalido', erro.message, { erros: [erro.message] });
				throw erro;
			}
		}
		const condicao = { [Op.and]: where };
		if (q.somente_total === '1') return { total: await model.count({ where: condicao }) };

		const catalogo = filtros.colunas();
		if (!tabelas.has('gnre')) catalogo.guias.sql = '0';
		if (!tabelas.has('parametro_gnre_padrao_estado')) catalogo.parametros.sql = '0';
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
		const [total, data] = await Promise.all([model.count({ where: condicao }), model.findAll(consulta)]);
		return { total, data };
	}

	function ordenacao(ordemPedida, extras) {
		try {
			const pedida = JSON.parse(ordemPedida || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES.includes(pedida.campo)) return [[pedida.campo, direcao], ['codigo', 'ASC']];
			if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['uf', 'ASC']];
		} catch (e) { /* ordem inválida: usa a padrão */ }
		return [['uf', 'ASC'], ['codigo_gnre', 'ASC'], ['codigo', 'ASC']];
	}

	async function incluir(corpo) {
		const dados = await validar(corpo);
		const registro = await model.create(dados);
		return ler(codigoReal(registro.codigo));
	}

	/** Devolve { antes, depois } para o log. */
	async function alterar(id, corpo) {
		const codigo = codigoReal(id);
		const antes = await lerOuFalhar(codigo);
		const dados = await validar(corpo, codigo);
		await model.update(dados, { where: { codigo } });
		return { antes, depois: await ler(codigo) };
	}

	/** Usos de cada registro: Map código -> ['3 guia(s) GNRe', ...] (tabela que o banco não tem é ignorada). */
	async function usos(codigos) {
		const { tabelas } = await estrutura();
		const porCodigo = new Map();
		for (const uso of USOS.filter((u) => tabelas.has(u.tabela))) {
			const linhas = await consultar(`SELECT ${colunaUso} codigo, COUNT(*) qtd FROM ${uso.tabela} WHERE ${colunaUso} IN (:codigos) GROUP BY ${colunaUso}`, { codigos });
			for (const linha of linhas) {
				const codigo = Number(linha.codigo);
				const lista = porCodigo.get(codigo) || [];
				lista.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(codigo, lista);
			}
		}
		return porCodigo;
	}

	/**
	 * Exclui os registros informados, tudo ou nada: se algum não existir ou estiver em uso, nenhum é excluído.
	 * Devolve os registros excluídos (para o log).
	 */
	async function excluir(ids) {
		const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
		if (!codigos.length) throw new ErroTabelaGnre('invalido', `Informe ${g('os', 'as')} ${plural} a excluir.`);

		const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
		const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
		const faltando = codigos.filter((c) => !encontrados.has(c));
		if (faltando.length) throw new ErroTabelaGnre('nao_encontrado', `${nomeMaiusculo}(s) GNRe não ${g('encontrado(s)', 'encontrada(s)')}: ${faltando.join(', ')}. Nada foi excluído.`);

		const emUso = await usos(codigos);
		if (emUso.size) {
			const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
				.map((r) => ({ codigo: r.codigo, descricao: `${r.uf} ${r.codigo_gnre} - ${r.descricao}`, usos: emUso.get(codigoReal(r.codigo)) }));
			const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
			throw new ErroTabelaGnre('em_uso', `${g('Nenhum', 'Nenhuma')} ${nome} foi ${g('excluído', 'excluída')}. Em uso: ${lista}.`, { bloqueados });
		}

		try {
			await model.destroy({ where: { codigo: { [Op.in]: codigos } } });
		} catch (erro) {
			if (['ER_ROW_IS_REFERENCED_2', 'ER_ROW_IS_REFERENCED'].includes(codigoDoErro(erro))) {
				throw new ErroTabelaGnre('em_uso', `${g('Nenhum', 'Nenhuma')} ${nome} foi ${g('excluído', 'excluída')}: ${g('ele', 'ela')} ainda é ${g('usado', 'usada')} em outro cadastro.`);
			}
			throw erro;
		}
		return registros;
	}

	return { lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir };
}

module.exports = { criarCadastroGnre, ErroTabelaGnre };
