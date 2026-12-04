const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { referenciaBloqueada } = require('../../utils/usos');
const regras = require('../../services/geral/carac_grade_regras');
const textosGrade = require('../../services/geral/grade_textos');
const integracoes = require('../../services/geral/carac_grade_integracoes');

/*
 * Cadastros > Produtos > Características de grade (carac_grade) e seus valores (itens_carac): ex.: COR com AZUL, VERDE;
 * TAMANHO com P, M, G. As variações das grades gravam o TEXTO do valor em itens_grade.VALOR. Como o cadastro do SAX
 * desktop (newsax, Forms And Units/_Shared/CadCaracGrade.pas), com as decisões de 14/11/2026 (regras puras em
 * services/geral/carac_grade_regras.js):
 *   - os valores mantêm o CODIGO ao gravar (o desktop apagava e recriava): a troca de posição remapeia os vínculos das
 *     integrações MKX e Xkey Marketplace, que ligam pela posição (ITEM);
 *   - renomear um valor atualiza o texto nas variações das grades e refaz a descrição dos produtos pelo modelo da grade
 *     (services/geral/grade_textos.js, a mesma regra da tela de grades); renomear a característica troca o marcador
 *     [NOME.x] nos modelos de nome das grades — tudo na mesma transação;
 *   - excluir valor ou característica em uso (variações, estrutura do item, revestimento, Mercos) responde 409 com a
 *     lista, sem excluir nada;
 *   - estrutura do item (principal.estrutura_item_caracteristica) editada por valor;
 *   - ao gravar, pendências de integração Mercos, Magento e Wapstore (só a característica marcada "Site").
 * A mais: "Variações com valor fora da lista" (GET /:id/fora_da_lista) e a substituição de um texto antigo por um valor
 * da lista (POST /:id/substituir).
 */

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > Grades > 057 - Características
const PERMISSAO = { novo: '057.02', alterar: '057.03', excluir: '057.04' };
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; Grades &gt; 057 - Características';
const ROTULOS = {
	descricao: 'Descrição', descricao_reduzida: 'Descrição reduzida', ordem: 'Ordem', site: 'Enviar para o site',
	caracteristica_visual: 'Característica visual', tipo_xplug: 'Tipo no MaestriaTech Marketplace / Mercos', valores: 'Valores',
	valores_reduzidos: 'Valores reduzidos', ids_externos: 'ID externo dos valores', estruturas: 'Estrutura dos itens',
	variacoes: 'Variações das grades atualizadas', modelos: 'Modelos de nome das grades', substituicao: 'Valor fora da lista substituído',
};
const LOG = { tabela: 'carac_grade', entidade: 'Característica de grade', rotulos: ROTULOS };
const ORDENACOES = { codigo: 'c.CODIGO', descricao: 'c.DESCRICAO', ordem: 'c.ORDEM', qtd_valores: 'qtd_valores', qtd_grades: 'qtd_grades' };
const SIM_NAO = { S: 'Sim', N: 'Não' };

const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const qtdTexto = (n, um, varios) => `${Number(n).toLocaleString('pt-BR')} ${Number(n) === 1 ? um : varios}`;

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} características de grade.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

function falha(res, erro) {
	if (erro && erro.status) return res.status(erro.status).json({ message: erro.message, ...(erro.extra || {}) });
	const tabela = referenciaBloqueada(erro);
	if (tabela) return res.status(409).json({ message: `O valor ainda é usado na tabela ${tabela} do MaestriaTech desktop.` });
	console.log(erro);
	return res.status(500).send({ erro: (erro && erro.message) || erro });
}

/** Consulta que tolera tabela/coluna que não existe na base (nem todo cliente tem todos os módulos). */
async function contarOpcional(sql, replacements, transaction) {
	try {
		const [l] = await consultar(sql, replacements, transaction);
		return Number(l && l.qtd) || 0;
	} catch (erro) {
		const codigo = erro && erro.original ? erro.original.code : '';
		if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'].includes(codigo)) return 0;
		throw erro;
	}
}

const SELECT = `
	SELECT c.CODIGO codigo, c.DESCRICAO descricao, c.DESCRICAO_REDUZIDA descricao_reduzida, c.ORDEM ordem,
		COALESCE(c.SITE, 'N') site, COALESCE(c.CARACTERISTICA_VISUAL, 'N') caracteristica_visual, c.CARACTERISTICA_PLUG4MARKET tipo_xplug,
		(SELECT COUNT(*) FROM itens_carac i WHERE i.CARAC = c.CODIGO) qtd_valores,
		(SELECT COUNT(DISTINCT g.GRADE) FROM itens_grade g WHERE g.CARAC = c.CODIGO) qtd_grades
	FROM carac_grade c`;

// ---------- Listagem ----------

/*
 * GET /carac_grade — listagem: busca (texto), id, uso nas grades (uso=S/N), filtro avançado (avancado, JSON validado pelo catálogo de
 * carac_grade_filtros.js; 422 se inválido), contagem do painel (somente_total=1), colunas escolhidas na grid
 * (colunas=a,b; as que não estão no SELECT base voltam como col_<chave>) e os valores (valores=S). Contrato usado pela
 * tela de grades: ?limit=-1&valores=S&ordem=[{campo:'ordem'}] -> data[].{codigo, descricao, descricao_reduzida, ordem,
 * valores[].{valor, valor_reduzido}} (só acrescente campos).
 */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];
		let repl = {};
		const busca = texto(q.texto);
		if (busca) {
			busca.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
				repl['t' + i] = `%${palavra}%`;
				const porCodigo = /^\d+$/.test(palavra) ? ` OR c.CODIGO = :c${i}` : '';
				if (porCodigo) repl['c' + i] = Number(helper.verificarDecodificarPk(palavra)) || 0;
				where.push(`(c.DESCRICAO LIKE :t${i} OR c.DESCRICAO_REDUZIDA LIKE :t${i} OR EXISTS (SELECT 1 FROM itens_carac i WHERE i.CARAC = c.CODIGO AND (i.VALOR LIKE :t${i} OR i.VALOR_REDUZIDO LIKE :t${i}))${porCodigo})`);
			});
		}
		if (q.id) {
			repl.ids = String(q.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0);
			where.push('c.CODIGO IN (:ids)');
		}
		// Uso nas grades (filtro rápido da tela): S = usada em alguma variação, N = sem uso
		if (['S', 'N'].includes(q.uso)) where.push(`${q.uso === 'N' ? 'NOT ' : ''}EXISTS (SELECT 1 FROM itens_grade g WHERE g.CARAC = c.CODIGO)`);
		const filtros = require('./carac_grade_filtros');
		if (q.avancado) {
			const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
			try {
				const avancado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
				if (avancado.sql) {
					where.push(avancado.sql);
					repl = { ...repl, ...avancado.repl };
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const sqlWhere = where.length ? ' WHERE ' + where.join(' AND ') : '';
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM carac_grade c${sqlWhere}`, repl);
		if (q.somente_total === '1') return res.json({ total });

		const colunasGrid = require('../../utils/colunas_grid');
		const catalogo = q.colunas ? filtros.colunas() : {};
		const colunas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtros.permitido(req)) : [];
		let order = 'c.DESCRICAO ASC, c.CODIGO';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const expressao = pedida && (ORDENACOES[pedida.campo] || colunasGrid.ordemDa(catalogo, colunas, pedida.campo));
			if (expressao) order = `${expressao} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, c.CODIGO`;
		} catch (e) { /* ordem inválida: usa a padrão */ }
		let limite = '';
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			limite = ' LIMIT :limit OFFSET :offset';
			repl.limit = limit;
			repl.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}
		const data = await consultar(`${SELECT.replace('FROM carac_grade c', `${colunasGrid.selectExtra(catalogo, colunas)} FROM carac_grade c`)}${sqlWhere} ORDER BY ${order}${limite}`, repl);
		// Valores de cada característica (montagem das variações da grade e coluna "Valores" da grid)
		if (data.length && (q.valores === 'S' || colunas.includes('valores'))) {
			const valores = await consultar(`SELECT i.CODIGO codigo, i.CARAC carac, i.ITEM item, i.VALOR valor, i.VALOR_REDUZIDO valor_reduzido, i.ID_EXTERNO id_externo,
					EXISTS (SELECT 1 FROM itens_grade g WHERE g.CARAC = i.CARAC AND g.VALOR = i.VALOR) em_uso
				FROM itens_carac i WHERE i.CARAC IN (:ids) ORDER BY i.ITEM`, { ids: data.map((c) => c.codigo) });
			data.forEach((c) => { c.valores = valores.filter((v) => v.carac === c.codigo).map((v) => ({ ...v, em_uso: Number(v.em_uso) === 1 })); });
		}
		res.json({ total, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** Próxima ordem livre (fim da lista), sem contar a característica `exceto`. */
async function proximaOrdem(exceto = 0, transaction) {
	const [l] = await consultar('SELECT COALESCE(MAX(ORDEM), 0) + 1 proxima FROM carac_grade WHERE CODIGO <> :exceto', { exceto }, transaction);
	return Number(l.proxima) || 1;
}

/** GET /carac_grade/contexto — integrações ativas (seção "Integrações" da tela) e a ordem de uma característica nova. */
module.exports.contexto = async function (req, res) {
	try {
		res.json({ proxima_ordem: await proximaOrdem(0), integracoes: await integracoes.ativas() });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// ---------- Leitura ----------

async function lerEstruturas(codigosValores, transaction) {
	if (!codigosValores.length) return [];
	try {
		return await consultar(`SELECT e.ITEM_CARACTERISTICA_ID valor, e.SEQ seq, e.SUBPRODUTO subproduto, e.QUANTIDADE quantidade, COALESCE(e.PERDA, 0) perda,
				TRIM(p.DESCRICAO) descricao, p.ATIVO ativo, p.NUM_ORIGINAL num_original,
				(SELECT TRIM(u.SIGLA) FROM unid_prod u WHERE u.PRODUTO = p.CODIGO ORDER BY u.PADR_SAI = 'S' DESC, u.ITEM LIMIT 1) unidade
			FROM ${PRI()}.estrutura_item_caracteristica e LEFT JOIN cad_prod p ON p.CODIGO = e.SUBPRODUTO
			WHERE e.ITEM_CARACTERISTICA_ID IN (:codigos) ORDER BY e.ITEM_CARACTERISTICA_ID, e.SEQ`, { codigos: codigosValores }, transaction);
	} catch (erro) {
		if (erro && erro.original && erro.original.code === 'ER_NO_SUCH_TABLE') return [];
		throw erro;
	}
}

async function ler(codigo, transaction) {
	const [carac] = await consultar(`${SELECT} WHERE c.CODIGO = :codigo`, { codigo }, transaction);
	if (!carac) return null;
	carac.valores = await consultar(`
		SELECT i.CODIGO codigo, i.ITEM item, i.VALOR valor, i.VALOR_REDUZIDO valor_reduzido, i.ID_EXTERNO id_externo,
			(SELECT COUNT(*) FROM itens_grade g WHERE g.CARAC = i.CARAC AND g.VALOR = i.VALOR) qtd_produtos,
			(SELECT COUNT(DISTINCT g.GRADE) FROM itens_grade g WHERE g.CARAC = i.CARAC AND g.VALOR = i.VALOR) qtd_grades
		FROM itens_carac i WHERE i.CARAC = :codigo ORDER BY i.ITEM`, { codigo }, transaction);
	const estruturas = await lerEstruturas(carac.valores.map((v) => v.codigo), transaction);
	carac.valores.forEach((v) => {
		v.qtd_produtos = Number(v.qtd_produtos) || 0;
		v.qtd_grades = Number(v.qtd_grades) || 0;
		v.estrutura = estruturas.filter((e) => Number(e.valor) === Number(v.codigo)).map((e) => ({ ...e, quantidade: Number(e.quantidade), perda: Number(e.perda) }));
	});
	return carac;
}

module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const carac = await ler(codigo);
		if (!carac) return res.status(404).json({ message: 'Característica não encontrada.' });
		const [fora] = await consultar('SELECT COUNT(*) qtd FROM itens_grade g WHERE g.CARAC = :codigo AND NOT EXISTS (SELECT 1 FROM itens_carac i WHERE i.CARAC = g.CARAC AND i.VALOR = g.VALOR)', { codigo });
		carac.qtd_fora_lista = Number(fora.qtd) || 0;
		carac.proxima_ordem = await proximaOrdem(codigo);
		carac.integracoes = await integracoes.ativas();
		res.json(carac);
	} catch (erro) {
		falha(res, erro);
	}
}

// ---------- Validação e usos ----------

/** Dados de apoio da validação (descrições/ordens das demais, valores atuais, produtos das estruturas). */
async function contextoValidacao(body, codigoAtual, atuais) {
	const outras = await consultar('SELECT CODIGO codigo, DESCRICAO descricao, ORDEM ordem FROM carac_grade WHERE CODIGO <> :codigo', { codigo: codigoAtual || 0 });
	const subprodutos = [...new Set((Array.isArray(body.valores) ? body.valores : [])
		.flatMap((v) => (v && Array.isArray(v.estrutura) ? v.estrutura : []).map((e) => Number(e && e.subproduto) || 0)).filter(Boolean))];
	const produtos = new Map();
	if (subprodutos.length) {
		(await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO IN (:subprodutos)', { subprodutos })).forEach((p) => produtos.set(Number(p.codigo), p));
	}
	return { outras, proximaOrdem: await proximaOrdem(codigoAtual || 0), atuais, produtos };
}

/**
 * Onde cada valor é usado (para não excluir): variações das grades (pelo texto), estrutura do item, revestimento e o
 * código do valor na Mercos. Devolve [{ codigo, valor, usos: ['3 variações em 2 grades', ...] }] só dos usados.
 */
async function usosDosValores(carac, valores, transaction) {
	const usados = [];
	for (const v of valores) {
		const usos = [];
		const [grade] = await consultar('SELECT COUNT(*) qtd, COUNT(DISTINCT GRADE) grades FROM itens_grade WHERE CARAC = :carac AND VALOR = :valor', { carac, valor: v.valor }, transaction);
		if (Number(grade.qtd)) usos.push(`${qtdTexto(grade.qtd, 'variação', 'variações')} em ${qtdTexto(grade.grades, 'grade', 'grades')}`);
		const estrutura = await contarOpcional(`SELECT COUNT(*) qtd FROM ${PRI()}.estrutura_item_caracteristica WHERE ITEM_CARACTERISTICA_ID = :codigo`, v, transaction);
		if (estrutura) usos.push(`estrutura do item com ${qtdTexto(estrutura, 'subproduto', 'subprodutos')} (retire a estrutura antes)`);
		const revestimento = await contarOpcional(`SELECT COUNT(*) qtd FROM ${PRI()}.revestimento WHERE ID_ITEM_CARAC = :codigo`, v, transaction);
		if (revestimento) usos.push(`${qtdTexto(revestimento, 'revestimento', 'revestimentos')} do MaestriaTech desktop`);
		const mercos = await contarOpcional('SELECT COUNT(*) qtd FROM item_caracteristica_grade_mercos WHERE CARACTERISTICA_ID = :codigo', v, transaction);
		if (mercos) usos.push('código na Mercos (integração)');
		if (usos.length) usados.push({ codigo: v.codigo, valor: texto(v.valor), usos });
	}
	return usados;
}

const listaUsos = (usados) => usados.map((u) => `${u.valor}: ${u.usos.join(', ')}`).join('; ');

// ---------- Gravação ----------

/** Linhas das integrações que ligam pela posição do valor (ITEM). */
const TABELAS_POR_ITEM = ['item_caracteristica_grade_mkx', 'item_caracte_grade_plug4market'];

async function porItemOpcional(sql, replacements, transaction) {
	try { await executar(sql, replacements, transaction); } catch (erro) {
		const codigo = erro && erro.original ? erro.original.code : '';
		if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) throw erro;
	}
}

async function gravarEstrutura(valor, estrutura, transaction) {
	await executar(`DELETE FROM ${PRI()}.estrutura_item_caracteristica WHERE ITEM_CARACTERISTICA_ID = :valor`, { valor }, transaction);
	for (const [i, e] of estrutura.entries()) {
		await executar(`INSERT INTO ${PRI()}.estrutura_item_caracteristica (ITEM_CARACTERISTICA_ID, SEQ, SUBPRODUTO, QUANTIDADE, PERDA) VALUES (:valor, :seq, :subproduto, :quantidade, :perda)`,
			{ valor, seq: i + 1, subproduto: e.subproduto, quantidade: e.quantidade, perda: e.perda }, transaction);
	}
}

/**
 * Grava os valores pelo plano: mantém o CODIGO, troca o texto nas variações das grades (renomeados), remapeia a posição
 * nas integrações (ITEM) e grava a estrutura de cada valor que veio com ela. Devolve os produtos cujo texto mudou.
 */
async function gravarValores(carac, valores, plano, transaction) {
	const produtos = new Set();
	let variacoes = 0;
	// Variações de cada valor renomeado (lidas antes de qualquer troca: troca A <-> B não mistura as variações)
	const linhasRenomeados = new Map();
	for (const r of plano.renomeados) {
		const linhas = await consultar('SELECT CODIGO codigo, PRODUTO produto FROM itens_grade WHERE CARAC = :carac AND VALOR = :valor', { carac, valor: r.deOriginal }, transaction);
		linhasRenomeados.set(r.codigo, linhas);
	}
	for (const r of plano.removidos) {
		await executar('DELETE FROM itens_carac WHERE CODIGO = :codigo', r, transaction);
	}
	// Posições temporárias, para não chocar com a chave única (CARAC, ITEM) nem misturar os vínculos das integrações
	await executar('UPDATE itens_carac SET ITEM = ITEM + 100000 WHERE CARAC = :carac', { carac }, transaction);
	for (const tabela of TABELAS_POR_ITEM) {
		await porItemOpcional(`UPDATE ${tabela} SET ITEM = ITEM + 100000 WHERE CARACTERISTICA_ID = :carac AND ITEM < 100000`, { carac }, transaction);
		for (const r of plano.removidos) await porItemOpcional(`DELETE FROM ${tabela} WHERE CARACTERISTICA_ID = :carac AND ITEM = :item`, { carac, item: Number(r.item) + 100000 }, transaction);
		for (const i of plano.itens) await porItemOpcional(`UPDATE ${tabela} SET ITEM = :para WHERE CARACTERISTICA_ID = :carac AND ITEM = :de`, { carac, de: i.de + 100000, para: i.para }, transaction);
		await porItemOpcional(`UPDATE ${tabela} SET ITEM = ITEM - 100000 WHERE CARACTERISTICA_ID = :carac AND ITEM >= 100000`, { carac }, transaction);
	}
	// Textos temporários dos renomeados (troca A <-> B sem chocar com a chave única do valor)
	for (const r of plano.renomeados) await executar("UPDATE itens_carac SET VALOR = CONCAT('~', CODIGO, '~') WHERE CODIGO = :codigo", r, transaction);
	for (const [i, v] of valores.entries()) {
		const campos = { ...v, item: i + 1, carac, id_externo: v.id_externo || null };
		if (v.codigo) {
			await executar('UPDATE itens_carac SET ITEM = :item, VALOR = :valor, VALOR_REDUZIDO = :valor_reduzido, ID_EXTERNO = :id_externo WHERE CODIGO = :codigo AND CARAC = :carac', campos, transaction);
		} else {
			const [id] = await publico.query('INSERT INTO itens_carac (CARAC, ITEM, VALOR, VALOR_REDUZIDO, ID_EXTERNO) VALUES (:carac, :item, :valor, :valor_reduzido, :id_externo)',
				{ replacements: campos, transaction, type: QueryTypes.INSERT });
			v.codigo = id;
		}
		if (v.estrutura) await gravarEstrutura(v.codigo, v.estrutura, transaction);
	}
	for (const r of plano.renomeados) {
		const linhas = linhasRenomeados.get(r.codigo) || [];
		if (!linhas.length) continue;
		await executar('UPDATE itens_grade SET VALOR = :valor WHERE CODIGO IN (:codigos)', { valor: r.para, codigos: linhas.map((l) => l.codigo) }, transaction);
		variacoes += linhas.length;
		linhas.forEach((l) => produtos.add(Number(l.produto)));
	}
	return { produtos, variacoes };
}

/**
 * Troca o nome da característica nos modelos de nome das grades ([NOME_ANTIGO.x] -> [NOME_NOVO.x]). Devolve quantas
 * grades mudaram.
 */
async function trocarMarcadoresGrades(antigo, novo, transaction) {
	if (!texto(antigo) || texto(antigo).toLocaleUpperCase('pt-BR') === texto(novo).toLocaleUpperCase('pt-BR')) return 0;
	const like = `%[${texto(antigo).replace(/[\\%_]/g, (c) => '\\' + c)}.%`;
	const grades = await consultar('SELECT CODIGO codigo, CONFIGURACAO_NOME_PRODUTO modelo FROM grades WHERE CONFIGURACAO_NOME_PRODUTO LIKE :like', { like }, transaction);
	let mudaram = 0;
	for (const g of grades) {
		const r = regras.trocarMarcadores(g.modelo, antigo, novo);
		if (!r.trocou) continue;
		if (r.modelo.length > 255) throw { status: 422, message: `O modelo de nome da grade ${g.codigo} passaria de 255 caracteres com o nome novo. Use um nome mais curto.` };
		await executar('UPDATE grades SET CONFIGURACAO_NOME_PRODUTO = :modelo WHERE CODIGO = :codigo', { modelo: r.modelo, codigo: g.codigo }, transaction);
		mudaram += 1;
	}
	return mudaram;
}

/** Produtos das grades da característica cujo modelo usa um marcador dela com um dos campos (e o valor, se informado). */
async function produtosPeloModelo(carac, nome, campos, valores, transaction) {
	const filtroValor = valores ? ' AND ig.VALOR IN (:valores)' : '';
	if (valores && !valores.length) return [];
	const linhas = await consultar(`SELECT ig.PRODUTO produto, g.CONFIGURACAO_NOME_PRODUTO modelo FROM itens_grade ig JOIN grades g ON g.CODIGO = ig.GRADE
		WHERE ig.CARAC = :carac AND TRIM(COALESCE(g.CONFIGURACAO_NOME_PRODUTO, '')) <> ''${filtroValor}`, { carac, valores }, transaction);
	return linhas.filter((l) => regras.usaMarcador(l.modelo, nome, campos)).map((l) => Number(l.produto));
}

const resumoValores = (c, campo) => (c.valores || []).filter((v) => texto(v[campo])).map((v) => (campo === 'valor' ? texto(v.valor) : `${texto(v.valor)}: ${texto(v[campo])}`)).join(campo === 'valor' ? ', ' : '; ');

function paraLog(c) {
	if (!c) return null;
	return {
		descricao: c.descricao, descricao_reduzida: c.descricao_reduzida, ordem: c.ordem,
		site: SIM_NAO[c.site] || c.site, caracteristica_visual: SIM_NAO[c.caracteristica_visual] || c.caracteristica_visual,
		tipo_xplug: regras.TIPOS_XPLUG[c.tipo_xplug] || '',
		valores: resumoValores(c, 'valor'), valores_reduzidos: resumoValores(c, 'valor_reduzido'), ids_externos: resumoValores(c, 'id_externo'),
		estruturas: (c.valores || []).filter((v) => v.estrutura && v.estrutura.length).map((v) => `${texto(v.valor)}: ${regras.resumoEstrutura(v.estrutura)}`).join(' | '),
	};
}

/** Campos da característica a gravar: site, visual e tipo só quando vieram (a seção "Integrações" pode estar oculta). */
function camposCarac(dados, atual = {}) {
	return {
		descricao: dados.descricao, descricao_reduzida: dados.descricao_reduzida, ordem: dados.ordem,
		site: dados.site === undefined ? (atual.site || 'N') : dados.site,
		caracteristica_visual: dados.caracteristica_visual === undefined ? (atual.caracteristica_visual || 'N') : dados.caracteristica_visual,
		tipo_xplug: dados.tipo_xplug === undefined ? (atual.tipo_xplug || null) : dados.tipo_xplug,
	};
}

/** Pendências de integração depois de gravar (falha vai só para o console, como o desktop: não desfaz a gravação). */
async function enviarPendencias(codigo, site) {
	try {
		return await integracoes.pendencias(codigo, site);
	} catch (erro) {
		console.error('Pendências de integração da característica de grade', codigo, erro && erro.message);
		return 0;
	}
}

function mensagemGravacao(base, extras) {
	const partes = [];
	if (extras.variacoes) partes.push(`${qtdTexto(extras.variacoes, 'variação de grade atualizada', 'variações de grade atualizadas')}`);
	if (extras.produtos) partes.push(`${qtdTexto(extras.produtos, 'produto com a descrição refeita', 'produtos com a descrição refeita')}`);
	if (extras.modelos) partes.push(`${qtdTexto(extras.modelos, 'modelo de nome de grade com o marcador trocado', 'modelos de nome de grade com o marcador trocado')}`);
	if (extras.pendencias) partes.push(`${qtdTexto(extras.pendencias, 'aviso às integrações na fila', 'avisos às integrações na fila')}`);
	return partes.length ? `${base} ${partes.join('; ')}.` : base;
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (057.02)');
	try {
		const body = req.body || {};
		const { dados, valores, problemas } = regras.validar(body, await contextoValidacao(body, 0, []));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		const c = camposCarac(dados);
		const codigo = await publico.transaction(async (transaction) => {
			const [id] = await publico.query(`INSERT INTO carac_grade (DESCRICAO, DESCRICAO_REDUZIDA, ORDEM, SITE, CARACTERISTICA_VISUAL, CARACTERISTICA_PLUG4MARKET)
				VALUES (:descricao, :descricao_reduzida, :ordem, :site, :caracteristica_visual, :tipo_xplug)`, { replacements: c, transaction, type: QueryTypes.INSERT });
			await gravarValores(id, valores, regras.planejarValores([], valores), transaction);
			return id;
		});
		const carac = await ler(codigo);
		const pendencias = await enviarPendencias(codigo, carac.site);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(carac), descricao: carac.descricao });
		res.json({ ...carac, mensagem: mensagemGravacao(`Característica ${codigo} cadastrada.`, { pendencias }) });
	} catch (erro) {
		falha(res, erro);
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar', 'Alterar (057.03)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	try {
		const antes = await ler(codigo);
		if (!antes) return res.status(404).json({ message: 'Característica não encontrada.' });
		const body = req.body || {};
		const { dados, valores, problemas } = regras.validar(body, await contextoValidacao(body, codigo, antes.valores));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		const plano = regras.planejarValores(antes.valores, valores);
		// Valor em uso não sai da lista: nada é gravado e a tela recebe onde cada um é usado
		const usados = await usosDosValores(codigo, plano.removidos);
		if (usados.length) {
			return res.status(409).json({ message: `Valor em uso não pode ser removido. ${listaUsos(usados)}.`, bloqueados: usados.map((u) => `${u.valor}: ${u.usos.join(', ')}`) });
		}
		const c = camposCarac(dados, antes);
		const extras = { variacoes: 0, produtos: 0, modelos: 0, avisos: [] };
		await publico.transaction(async (transaction) => {
			await executar(`UPDATE carac_grade SET DESCRICAO = :descricao, DESCRICAO_REDUZIDA = :descricao_reduzida, ORDEM = :ordem, SITE = :site,
				CARACTERISTICA_VISUAL = :caracteristica_visual, CARACTERISTICA_PLUG4MARKET = :tipo_xplug WHERE CODIGO = :codigo`, { ...c, codigo }, transaction);
			const r = await gravarValores(codigo, valores, plano, transaction);
			extras.variacoes = r.variacoes;
			extras.modelos = await trocarMarcadoresGrades(antes.descricao, dados.descricao, transaction);
			// Descrições dos produtos pelo modelo da grade: valores renomeados, valores reduzidos e o nome da característica
			const produtos = new Set(r.produtos);
			const reduzidos = valores.filter((v) => plano.reduzidos.includes(v.codigo)).map((v) => v.valor);
			(await produtosPeloModelo(codigo, dados.descricao, ['VALOR_REDUZIDO'], reduzidos, transaction)).forEach((p) => produtos.add(p));
			if (texto(antes.descricao) !== dados.descricao || texto(antes.descricao_reduzida) !== dados.descricao_reduzida) {
				(await produtosPeloModelo(codigo, dados.descricao, ['DESCRIÇÃO'], null, transaction)).forEach((p) => produtos.add(p));
			}
			const t = await textosGrade.refazer([...produtos], transaction);
			extras.produtos = t.alterados.length;
			extras.avisos = t.avisos;
		});
		const depois = await ler(codigo);
		const pendencias = await enviarPendencias(codigo, depois.site);
		const logAntes = paraLog(antes);
		const logDepois = paraLog(depois);
		if (extras.variacoes) logDepois.variacoes = `${extras.variacoes} variação(ões), ${extras.produtos} produto(s) com a descrição refeita`;
		if (extras.modelos) logDepois.modelos = `${extras.modelos} grade(s) com o marcador [${texto(antes.descricao).toLocaleUpperCase('pt-BR')}.…] trocado`;
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: logAntes, depois: logDepois, descricao: depois.descricao });
		res.json({ ...depois, avisos: extras.avisos, mensagem: mensagemGravacao('Característica atualizada.', { ...extras, pendencias }) });
	} catch (erro) {
		falha(res, erro);
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.excluir, req.userId)) return semPermissao(res, 'excluir', 'Excluir (057.04)');
	const codigos = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean);
	try {
		const caracs = [];
		for (const codigo of codigos) {
			const c = await ler(codigo);
			if (c) caracs.push(c);
		}
		if (!caracs.length) return res.status(404).json({ message: 'Característica(s) não encontrada(s).' });
		// Tudo ou nada: se alguma estiver em uso, nenhuma é excluída
		const bloqueados = [];
		for (const c of caracs) {
			const usos = [];
			const [g] = await consultar('SELECT COUNT(*) qtd, COUNT(DISTINCT GRADE) grades FROM itens_grade WHERE CARAC = :codigo', c);
			if (Number(g.qtd)) usos.push(`${qtdTexto(g.qtd, 'variação', 'variações')} em ${qtdTexto(g.grades, 'grade', 'grades')}`);
			const valores = await usosDosValores(c.codigo, c.valores);
			valores.forEach((v) => v.usos.filter((u) => !/variaç/.test(u)).forEach((u) => usos.push(`valor ${v.valor}: ${u}`)));
			if (usos.length) bloqueados.push(`${c.codigo} - ${texto(c.descricao)}: ${usos.join('; ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: `Característica em uso não pode ser excluída. ${bloqueados.join(' | ')}`, bloqueados });
		}
		await publico.transaction(async (transaction) => {
			for (const c of caracs) {
				await executar('DELETE FROM itens_carac WHERE CARAC = :codigo', c, transaction);
				// Vínculos das integrações MKX e Xkey Marketplace saem junto (chave estrangeira em cascata)
				await executar('DELETE FROM carac_grade WHERE CODIGO = :codigo', c, transaction);
			}
		});
		for (const c of caracs) await auditoria.registrar(req, { ...LOG, registroId: c.codigo, acao: 'E', antes: paraLog(c), descricao: c.descricao });
		res.json({ message: `${qtdTexto(caracs.length, 'característica removida', 'características removidas')}.` });
	} catch (erro) {
		falha(res, erro);
	}
}

// ---------- Variações com valor fora da lista ----------

/**
 * GET /carac_grade/:id/fora_da_lista — variações cujo texto não existe entre os valores da característica (sobras de
 * valores renomeados ou excluídos no desktop), agrupadas pelo texto, com as grades. As vazias aparecem para correção
 * manual na tela de grades.
 */
module.exports.foraDaLista = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [carac] = await consultar('SELECT CODIGO codigo, DESCRICAO descricao FROM carac_grade WHERE CODIGO = :codigo', { codigo });
		if (!carac) return res.status(404).json({ message: 'Característica não encontrada.' });
		const linhas = await consultar(`SELECT ig.VALOR valor, ig.GRADE grade, TRIM(g.DESCRICAO) grade_descricao, COUNT(*) qtd
			FROM itens_grade ig LEFT JOIN grades g ON g.CODIGO = ig.GRADE
			WHERE ig.CARAC = :codigo AND NOT EXISTS (SELECT 1 FROM itens_carac i WHERE i.CARAC = ig.CARAC AND i.VALOR = ig.VALOR)
			GROUP BY ig.VALOR, ig.GRADE ORDER BY ig.VALOR, g.DESCRICAO`, { codigo });
		const grupos = new Map();
		for (const l of linhas) {
			const k = texto(l.valor).toLocaleUpperCase('pt-BR');
			if (!grupos.has(k)) grupos.set(k, { valor: l.valor === null ? '' : l.valor, vazio: !texto(l.valor), qtd: 0, grades: [] });
			const g = grupos.get(k);
			g.qtd += Number(l.qtd);
			g.grades.push({ codigo: l.grade, descricao: l.grade_descricao || `Grade ${l.grade}`, qtd: Number(l.qtd) });
		}
		const valores = await consultar('SELECT CODIGO codigo, VALOR valor FROM itens_carac WHERE CARAC = :codigo ORDER BY ITEM', { codigo });
		const data = [...grupos.values()];
		res.json({ caracteristica: carac, total: data.reduce((s, g) => s + g.qtd, 0), data, valores });
	} catch (erro) {
		falha(res, erro);
	}
}

/**
 * POST /carac_grade/:id/substituir { de, para } — troca o texto antigo `de` (fora da lista) pelo valor `para` da lista
 * em todas as variações da característica e refaz a descrição dos produtos pelo modelo da grade, numa transação.
 * Recusa (422) se alguma grade ficar com duas variações iguais.
 */
module.exports.substituir = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar', 'Alterar (057.03)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	try {
		const carac = await ler(codigo);
		if (!carac) return res.status(404).json({ message: 'Característica não encontrada.' });
		const body = req.body || {};
		const de = body.de === null || body.de === undefined ? '' : String(body.de);
		const destino = carac.valores.find((v) => regras.chave(v.valor) === regras.chave(body.para));
		const problemas = [];
		if (!texto(de)) problemas.push('Variações sem valor não podem ser substituídas aqui: abra cada grade e escolha o valor da variação');
		if (!destino) problemas.push('Escolha um valor da lista da característica');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		const linhas = await consultar(`SELECT ig.CODIGO codigo, ig.GRADE grade, ig.PRODUTO produto FROM itens_grade ig
			WHERE ig.CARAC = :codigo AND ig.VALOR = :de AND NOT EXISTS (SELECT 1 FROM itens_carac i WHERE i.CARAC = ig.CARAC AND i.VALOR = ig.VALOR)`, { codigo, de });
		if (!linhas.length) return res.status(404).json({ message: `Nenhuma variação com o valor "${texto(de)}" fora da lista.` });
		// As variações das grades atingidas ficariam repetidas?
		const grades = [...new Set(linhas.map((l) => l.grade))];
		const trocados = new Set(linhas.map((l) => l.codigo));
		const todas = await consultar('SELECT CODIGO codigo, GRADE grade, PRODUTO produto, CARAC carac, VALOR valor FROM itens_grade WHERE GRADE IN (:grades)', { grades });
		const variacoes = new Map();
		todas.forEach((l) => {
			const k = `${l.grade}|${l.produto}`;
			if (!variacoes.has(k)) variacoes.set(k, { grade: l.grade, produto: l.produto, valores: {} });
			variacoes.get(k).valores[l.carac] = trocados.has(l.codigo) ? destino.valor : l.valor;
		});
		const repetidas = regras.combinacoesRepetidas([...variacoes.values()]);
		if (repetidas.length) {
			const lista = repetidas.slice(0, 10).map((r) => `grade ${r.grade}: ${r.combinacao} (produtos ${r.produtos.join(', ')})`);
			return res.status(422).json({ message: `A troca deixaria variações repetidas: ${lista.join('; ')}. Corrija essas grades antes.`, erros: lista });
		}
		const resultado = await publico.transaction(async (transaction) => {
			await executar('UPDATE itens_grade SET VALOR = :valor WHERE CODIGO IN (:codigos)', { valor: destino.valor, codigos: [...trocados] }, transaction);
			return textosGrade.refazer(linhas.map((l) => l.produto), transaction);
		});
		const resumo = `${qtdTexto(linhas.length, 'variação', 'variações')} em ${qtdTexto(grades.length, 'grade', 'grades')}`;
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A', descricao: carac.descricao,
			antes: { substituicao: texto(de) }, depois: { substituicao: `${destino.valor} (${resumo}; ${resultado.alterados.length} produto(s) com a descrição refeita)` },
		});
		res.json({
			message: `"${texto(de)}" trocado por "${destino.valor}" em ${resumo}; ${qtdTexto(resultado.alterados.length, 'produto com a descrição refeita', 'produtos com a descrição refeita')}.`,
			variacoes: linhas.length, grades: grades.length, produtos: resultado.alterados.length, avisos: resultado.avisos,
		});
	} catch (erro) {
		falha(res, erro);
	}
}

module.exports.interno = { ler, paraLog, usosDosValores, gravarValores, trocarMarcadoresGrades, LOG, PERMISSAO };
