const fs = require('fs');
const path = require('path');
const formidable = require('formidable');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const precos = require('../../services/precos');
const fotos = require('../compra/produto_fotos');
const precosProduto = require('../compra/produto_precos');
const grade = require('./grade_cadastro');

/*
 * Cadastro de grades — o que não vai no PUT da grade:
 *
 *   GET    /grade/:id/precos                    tabelas do usuário com o preço da grade (busca e páginas)
 *   GET    /grade/:id/precos/:tabela            demonstrativo da tabela da grade (mesmo cálculo do cadastro de produtos)
 *   POST   /grade/:id/precos/:tabela/simular    demonstrativo com as edições da tela e o custo médio digitado ({ edicoes, custo })
 *   GET    /grade/:id/unidades                  unidades de outra grade ("Copiar unidades de outra grade", btnCopiarUnidadeDeMediaClick)
 *   GET    /grade/:id/etiquetas                 etiquetas de outra grade ("Copiar etiquetas de outra grade", btnCopiarEtiquetaClick)
 *   GET    /grade/:id/fotos · POST /grade/:id/fotos · PUT /grade/:id/fotos/ordem · DELETE /grade/:id/fotos/:foto   (300.03)
 *   GET    /grade/foto/arquivo/:codigo          imagem (?largura= miniatura)
 *
 * Preços: as edições de cada tabela vão no PUT /grade/:id (precos_edicoes, custo_medio, ult_custo) e são gravadas por
 * services/precos/grade.js e replicadas nas variações (interno.gravarPrecos).
 * Fotos (fotos_grade), como o desktop (salvarFotos 8292 e u_dm_grade.atualizarFotosDoProduto 1323): a foto da grade vale
 * para todos os produtos dela (fotos_prod com a mesma sequência). Parâmetro GRAVAR_FOTO: no modo "caminho do arquivo",
 * com a pasta de fotos acessível, o arquivo vai para a pasta como G<grade>-<item>.<ext> (o desktop gravava o caminho
 * escolhido pelo usuário); senão a imagem fica no banco.
 */

const { consultar, executar, inserir, texto, lerGrade, logCom, paraLog, PERMISSAO, semPermissao } = grade.interno;
const PERMISSAO_CUSTOS = { ver: '009.11', ultimoCusto: '009.18', custoComposicao: '009.24' };
const CAMINHO_009 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const num = (v) => Number(v) || 0;
const codigoGrade = (id) => Number(helper.verificarDecodificarPk(id)) || 0;
const numero = (valor) => {
	if (valor === null || valor === undefined || valor === '') return 0;
	if (typeof valor === 'number') return valor;
	const t = String(valor).trim();
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};
const dataIso = (v) => {
	if (!v) return '';
	const t = v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
const erro500 = (res, erro) => { console.log(erro); res.status(500).send({ erro: (erro && erro.message) || erro }); };

// ---------- Preços ----------

/** Resposta do demonstrativo de uma tabela da grade (como a de produto_precos.js). */
async function resposta(req, dados, e, { perm, alterados = [] }) {
	const t = dados.tabela;
	const tabela = Number(t.CODIGO);
	const [base, dependentes, niveis, margens] = await Promise.all([
		num(t.TABELA_BASE_ID) ? consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM tab_precos WHERE CODIGO = :c', { c: num(t.TABELA_BASE_ID) }) : [],
		consultar("SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM tab_precos WHERE TABELA_BASE_ID = :t AND ATIVO = 'S' ORDER BY DESCRICAO", { t: tabela }),
		consultar(`SELECT TRIM(n.SIGLA) sigla, a.LBV_PADRAO lbv FROM tab_precos_niveis a JOIN niveis n ON n.CODIGO = a.NIVEL WHERE a.TAB_PRECO = :t AND a.LBV_PADRAO > 0`, { t: tabela }).catch(() => []),
		consultar(`SELECT TRIM(cm.DESCRICAO) nome, IF(COALESCE(mg.PERCENTUAL, 0) > 0, mg.PERCENTUAL, cm.PERC) perc FROM margem_grade mg
			LEFT JOIN comp_margem cm ON cm.CODIGO = mg.MARGEM WHERE mg.GRADE = :g AND mg.TABELA = :t AND COALESCE(mg.PROMOCAO, 'N') <> 'S' ORDER BY cm.DESCRICAO`, { g: dados.ctx.produto.codigo, t: tabela }).catch(() => []),
	]);
	const demo = precos.produto.demonstrativo(e);
	if (!perm.custos) precosProduto.interno.ocultarCustos(demo);
	return {
		tabela: {
			codigo: tabela, nome: String(t.DESCRICAO || '').trim(), padrao: t.PADRAO === 'S', ajuste_custo: e.ajusteTabela, ajuste_desconto: e.ajusteDesc,
			base: base[0] || null, dependentes,
			reajuste_base: base[0] ? { tipo: t.TIPO_REAJUSTE_TABELA_BASE || 'PERCENTUAL', valor: num(t.VALOR_REAJUSTE_TABELA_BASE), percentual: num(t.PERCENTUAL_REAJUSTE_TABELA_BASE) } : null,
		},
		sem_preco: !!e.virtual, demonstrativo: demo, alterados,
		lbv_niveis: Object.fromEntries(niveis.map((n) => [String(n.sigla).charAt(0), num(n.lbv)])),
		margens: margens.map((m) => ({ nome: m.nome, perc: num(m.perc) })),
		ajustes_custo: precos.produto.AJUSTES_CUSTO, pode_alterar: perm.alterar, custos_ocultos: !perm.custos,
		todas_as_tabelas: helper.ehSupervisor(req.supervisor) || !!req.restrito,
	};
}

/** GET /grade/:id/precos — tabelas do usuário com o preço da grade. */
module.exports.precosListar = async function (req, res) {
	try {
		const codigo = String(req.params.id) === 'novo' ? 0 : codigoGrade(req.params.id);
		const perm = await precosProduto.interno.permissoes(req);
		const c = precosProduto.interno.condicaoUsuario(req);
		const busca = String(req.query.texto || '').trim();
		const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
		const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
		const repl = { codigo, ...c.repl, limit, offset };
		let filtro = '';
		if (busca) {
			filtro = ' AND (tp.DESCRICAO LIKE :texto OR tp.CODIGO = :numero)';
			repl.texto = `%${busca}%`;
			repl.numero = /^\d+$/.test(busca) ? Number(busca) : -1;
		}
		const where = `WHERE tp.ATIVO = 'S'${c.sql}${filtro}`;
		const [[total], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total FROM tab_precos tp ${where}`, repl),
			consultar(`SELECT tp.CODIGO tabela, TRIM(tp.DESCRICAO) nome, tp.PADRAO padrao, COALESCE(tp.TABELA_BASE_ID, 0) base,
					gt.CODIGO linha, gt.PRECO preco, gt.LBV lbv, gt.PROMOCAO promocao, gt.VALID_PROM valid_prom, gt.PROMOCIONAL_MARCADO promocional
				FROM tab_precos tp LEFT JOIN grade_tabprecos gt ON gt.TABELA = tp.CODIGO AND gt.GRADE = :codigo AND gt.LIG_PROD_REFERENCIA = 0
				${where} ORDER BY tp.PADRAO = 'S' DESC, tp.DESCRICAO, tp.CODIGO LIMIT :limit OFFSET :offset`, repl),
		]);
		const hoje = dataIso(new Date());
		res.json({
			total: Number(total.total) || 0,
			data: linhas.map((l) => {
				const validade = dataIso(l.valid_prom);
				return {
					tabela: Number(l.tabela), nome: l.nome, padrao: l.padrao === 'S', dependente: num(l.base) > 0, tem_preco: !!l.linha,
					preco: num(l.preco), lbv: perm.custos && l.linha ? num(l.lbv) : null, promocao: num(l.promocao), validade_promocao: validade,
					promocao_ativa: l.promocional === 'S' && num(l.promocao) > 0 && (!validade || validade >= hoje),
				};
			}),
		});
	} catch (erro) { erro500(res, erro); }
};

async function carregarDoPedido(req, res) {
	const codigo = codigoGrade(req.params.id);
	const tabela = Number(req.params.tabela) || 0;
	const c = precosProduto.interno.condicaoUsuario(req);
	const [t] = await consultar(`SELECT tp.CODIGO FROM tab_precos tp WHERE tp.CODIGO = :tabela AND tp.ATIVO = 'S'${c.sql}`, { tabela, ...c.repl });
	if (!t) { res.status(404).json({ message: 'Tabela de preço não encontrada, inativa ou não liberada para você (Colaboradores > Tabelas de preço).' }); return null; }
	const dados = codigo ? await precos.grade.carregar(codigo, tabela) : null;
	if (!dados) { res.status(404).json({ message: 'Grade não encontrada.' }); return null; }
	return dados;
}

/** GET /grade/:id/precos/:tabela */
module.exports.precosLer = async function (req, res) {
	try {
		const dados = await carregarDoPedido(req, res);
		if (!dados) return;
		const perm = await precosProduto.interno.permissoes(req);
		const { final } = precos.grade.simular(dados, []);
		res.json(await resposta(req, dados, final, { perm }));
	} catch (erro) { erro500(res, erro); }
};

/** POST /grade/:id/precos/:tabela/simular — { edicoes, custo } (não grava). */
module.exports.precosSimular = async function (req, res) {
	try {
		const dados = await carregarDoPedido(req, res);
		if (!dados) return;
		const perm = await precosProduto.interno.permissoes(req);
		const corpo = req.body || {};
		const conferido = await precosProduto.interno.conferirGravacao(req, [{ tabela: Number(req.params.tabela), edicoes: corpo.edicoes || [] }]);
		if (conferido.erro && conferido.erro.funcoes && conferido.erro.acao.includes('margens')) return precosProduto.interno.semPermissao(res, conferido.erro.acao, conferido.erro.funcoes);
		const edicoes = (Array.isArray(corpo.edicoes) ? corpo.edicoes : []).filter((x) => x && precos.produto.CAMPOS[x.campo]);
		const custo = perm.custos && corpo.custo !== undefined && corpo.custo !== '' ? numero(corpo.custo) : undefined;
		const { inicial, final } = precos.grade.simular(dados, edicoes, { custo: Number.isNaN(custo) ? undefined : custo });
		const base = precos.grade.simular(dados, []).inicial;
		res.json(await resposta(req, dados, final, { perm, alterados: precos.produto.alterados(base, final).concat(inicial.custo !== base.custo ? ['custo'] : []) }));
	} catch (erro) { erro500(res, erro); }
};

/** Custo médio e último custo vindos do PUT (só quando mudam): permissões e valores. */
async function conferirCusto(req, body, antes, problemas) {
	const r = { custoMudou: false, custoMedio: undefined, ultCusto: undefined, erro: null };
	const verCustos = await helper.verificarPermissao(PERMISSAO_CUSTOS.ver, req.userId);
	if (body.custo_medio !== undefined && body.custo_medio !== null && verCustos) {
		const v = numero(body.custo_medio);
		if (Number.isNaN(v) || v < 0) problemas.push('Custo médio: valor inválido');
		else if (Math.abs(v - num(antes.custo_medio)) > 1e-7) { r.custoMedio = v; r.custoMudou = true; }
	}
	if (body.ult_custo !== undefined && body.ult_custo !== null && verCustos) {
		const v = numero(body.ult_custo);
		if (Number.isNaN(v) || v < 0) problemas.push('Último custo: valor inválido');
		else if (Math.abs(v - num(antes.ult_custo)) > 1e-7) r.ultCusto = v;
	}
	if (r.custoMedio !== undefined && !(await precosProduto.interno.permissoes(req)).alterar) {
		r.erro = `Você não tem permissão para alterar o custo médio da grade.<br><br><b>Solicite a um supervisor a liberação de uma destas funções no caminho:</b><br><small>${CAMINHO_009} &gt; Marcar Acessar a guia Custos Preços (009.17)</small><br><small>ou ${CAMINHO_009} &gt; Marcar Preços/promoções do produto (009.22)</small>`;
	}
	if (r.ultCusto !== undefined && !await helper.verificarPermissao(PERMISSAO_CUSTOS.ultimoCusto, req.userId)) {
		r.erro = `Você não tem permissão para alterar o último custo.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_009} &gt; Marcar Alterar o último custo (009.18)</small>`;
	}
	return r;
}

/** Edições de preço do PUT (mesmas regras do cadastro de produtos: tabelas liberadas, 009.17/009.22 e 009.11). */
async function conferirEdicoes(req, corpo) {
	return precosProduto.interno.conferirGravacao(req, corpo);
}

/**
 * Grava os preços da grade e replica nas variações (dentro da transação do PUT): custo médio e último custo da grade
 * (com o recálculo das tabelas da grade), as edições de cada tabela e, nas variações, as mesmas edições (e o custo
 * novo, quando o usuário confirmou).
 */
async function gravarPrecos(codigo, { custo, edicoes = [], custoNasVariacoes = false, unidades = [] }, { transaction, usuario = 0 }) {
	if (custo && (custo.custoMedio !== undefined || custo.ultCusto !== undefined)) {
		await precos.grade.gravarCusto(codigo, { custoMedio: custo.custoMedio, ultCusto: custo.ultCusto }, { transaction });
	}
	const finais = [];
	for (const item of edicoes) {
		const r = await precos.grade.gravarEdicoes(codigo, item.tabela, item.edicoes, { transaction });
		if (r.alterou) finais.push({ tabela: item.tabela, final: r.final });
	}
	const produtos = (await consultar('SELECT CODIGO codigo FROM cad_prod WHERE GRADE = :codigo', { codigo }, transaction)).map((p) => Number(p.codigo));
	if (!produtos.length) return;
	if (custoNasVariacoes && custo && (custo.custoMedio !== undefined || custo.ultCusto !== undefined)) {
		await precos.grade.custoNasVariacoes(produtos, { custoMedio: custo.custoMedio, ultCusto: custo.ultCusto }, { transaction, usuario });
	}
	if (!finais.length) return;
	const codunidDoItem = new Map(unidades.map((u, i) => [i + 1, Number(u.codunid)]));
	for (const p of produtos) {
		const doProduto = await consultar('SELECT CODIGO codigo, ITEM item, CODUNID codunid, PADR_SAI padr_sai FROM unid_prod WHERE PRODUTO = :p', { p }, transaction);
		const saida = doProduto.find((u) => u.padr_sai === 'S');
		const itemProduto = (itemGrade) => {
			const u = doProduto.find((x) => Number(x.codunid) === codunidDoItem.get(Number(itemGrade)));
			return u ? Number(u.item) : 0;
		};
		for (const f of finais) {
			const lista = precos.grade.edicoesParaVariacao(f.final, { margem: true, itemProduto });
			await precos.produto.gravarEdicoes(p, f.tabela, lista, { transaction, usuario, unidProd: saida ? saida.codigo : null });
		}
	}
}

// ---------- Cópias de outra grade ----------

/** GET /grade/:id/unidades — unidades de outra grade, no formato da tela (sem o código da linha). */
module.exports.unidades = async function (req, res) {
	try {
		const codigo = codigoGrade(req.params.id);
		const [g] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM grades WHERE CODIGO = :codigo', { codigo });
		if (!g) return res.status(404).json({ message: 'Grade não encontrada.' });
		const unidades = await consultar(`SELECT u.ITEM item, u.CODUNID codunid, TRIM(u.SIGLA) sigla, TRIM(u.DESCRICAO) descricao, u.FRACIONAVEL fracionavel,
			u.FATOR_QTDE fator_qtde, u.FATOR_VAL fator_val, u.PADR_ENT padr_ent, u.PADR_SAI padr_sai FROM unid_grade u WHERE u.GRADE = :codigo ORDER BY u.ITEM`, { codigo });
		// O código de barras não vem: ele leva o código da grade de origem (como o desktop, ListaUnidades)
		res.json({ grade: g, unidades: unidades.map((u) => ({ ...u, codigo: 0, codigo_barras: '' })) });
	} catch (erro) { erro500(res, erro); }
};

/** GET /grade/:id/etiquetas — etiquetas de outra grade. */
module.exports.etiquetas = async function (req, res) {
	try {
		const codigo = codigoGrade(req.params.id);
		const [g] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM grades WHERE CODIGO = :codigo', { codigo });
		if (!g) return res.status(404).json({ message: 'Grade não encontrada.' });
		const etiquetas = await consultar(`SELECT gi.IMAGEM_ID imagem, gi.SEQUENCIA sequencia, TRIM(i.DESCRICAO) descricao FROM grade_imagem gi
			JOIN imagem i ON i.ID = gi.IMAGEM_ID WHERE gi.GRADE_ID = :codigo ORDER BY gi.SEQUENCIA, gi.ID`, { codigo });
		res.json({ grade: g, etiquetas });
	} catch (erro) { erro500(res, erro); }
};

// ---------- Fotos ----------

const TAMANHO_MAX_FOTO = 5 * 1024 * 1024;
const EXTENSOES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' };
const nomeArquivoGrade = (codigo, seq, ext) => `G${Number(codigo)}-${String(Number(seq)).padStart(3, '0')}${ext}`;
const arquivoDaGrade = (nome, codigo) => new RegExp(`^G${Number(codigo)}-\\d+\\.[A-Za-z0-9]{2,5}$`).test(String(nome || ''));

async function listarFotos(codigo, transaction) {
	const linhas = await consultar(`SELECT CODIGO codigo, SEQ seq, DESCRICAO descricao, IF(LENGTH(FOTO) <= 255, FOTO, NULL) curto FROM fotos_grade WHERE GRADE = :codigo ORDER BY SEQ`, { codigo }, transaction);
	return linhas.map(({ curto, ...f }) => {
		const c = fotos.conteudoFoto(curto);
		return { ...f, arquivo: c.tipo === 'arquivo' ? c.nome : '', principal: false };
	}).map((f, i) => ({ ...f, principal: i === 0 }));
}

/** As fotos da grade em todos os produtos dela, pela sequência (atualizarFotosDoProduto: sai a que não existe mais). */
async function fotosNasVariacoes(codigo, transaction) {
	const r = { grade: codigo };
	await executar(`DELETE fp FROM fotos_prod fp JOIN cad_prod p ON p.CODIGO = fp.PRODUTO AND p.GRADE = :grade
		WHERE NOT EXISTS (SELECT 1 FROM fotos_grade fg WHERE fg.GRADE = :grade AND fg.SEQ = fp.SEQ)`, r, transaction);
	await executar(`UPDATE fotos_prod fp JOIN cad_prod p ON p.CODIGO = fp.PRODUTO AND p.GRADE = :grade
		JOIN fotos_grade fg ON fg.GRADE = :grade AND fg.SEQ = fp.SEQ SET fp.DESCRICAO = fg.DESCRICAO, fp.FOTO = fg.FOTO`, r, transaction);
	await executar(`INSERT INTO fotos_prod (PRODUTO, SEQ, DESCRICAO, FOTO) SELECT p.CODIGO, fg.SEQ, fg.DESCRICAO, fg.FOTO
		FROM cad_prod p JOIN fotos_grade fg ON fg.GRADE = :grade WHERE p.GRADE = :grade
		AND NOT EXISTS (SELECT 1 FROM fotos_prod x WHERE x.PRODUTO = p.CODIGO AND x.SEQ = fg.SEQ)`, r, transaction);
}

async function gradeExistente(req, res) {
	const codigo = codigoGrade(req.params.id);
	const [g] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM grades WHERE CODIGO = :codigo', { codigo });
	if (!g) { res.status(404).json({ message: 'Grade não encontrada.' }); return null; }
	return g;
}

const registrarFoto = (req, g, antes, depois, rotulo) => auditoria.registrar(req, { tabela: 'grades', entidade: 'Grade de produtos', registroId: g.codigo, acao: 'A', antes: { foto: antes }, depois: { foto: depois }, rotulos: { foto: rotulo }, descricao: g.descricao });

module.exports.fotoListar = async function (req, res) {
	try {
		const g = await gradeExistente(req, res);
		if (!g) return;
		res.json({ fotos: await listarFotos(g.codigo), situacao: fotos.situacao(await fotos.configuracao()) });
	} catch (erro) { erro500(res, erro); }
};

module.exports.fotoArquivo = async function (req, res) {
	try {
		const [foto] = await consultar('SELECT FOTO foto FROM fotos_grade WHERE CODIGO = :id', { id: Number(req.params.codigo) || 0 });
		const conteudo = foto ? fotos.conteudoFoto(foto.foto) : { tipo: 'vazia' };
		let imagem = null;
		if (conteudo.tipo === 'imagem') imagem = { buffer: conteudo.buffer, mime: conteudo.mime };
		else if (conteudo.tipo === 'arquivo') imagem = await fotos.lerArquivo(conteudo.nome);
		if (!imagem) return res.status(404).end();
		return await require('../../services/compras/produto_miniatura').responder(req, res, imagem);
	} catch (erro) {
		console.log(erro);
		res.status(500).end();
	}
};

module.exports.fotoEnviar = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar as fotos de', 'Alterar (300.03)');
	const g = await gradeExistente(req, res).catch((e) => { erro500(res, e); return null; });
	if (!g) return;
	const form = new formidable.IncomingForm({ maxFileSize: TAMANHO_MAX_FOTO });
	form.parse(req, async (erroForm, campos, arquivos) => {
		const arquivo = arquivos && (arquivos.foto || Object.values(arquivos)[0]);
		let gravado = null;
		let cfg = null;
		try {
			if (erroForm) return res.status(422).json({ message: 'A foto deve ter até 5 MB.' });
			if (!arquivo) return res.status(422).json({ message: 'Escolha a foto.' });
			const conteudo = fs.readFileSync(arquivo.filepath);
			const mime = fotos.tipoImagem(conteudo);
			cfg = await fotos.configuracao();
			if (!mime) return res.status(422).json({ message: 'O arquivo não é uma imagem JPG ou PNG.' });
			if (!fotos.formatosAceitos(cfg).includes(mime)) return res.status(422).json({ message: fotos.recusaFormato(cfg) });
			const descricao = String(arquivo.originalFilename || 'FOTO').replace(/\.[^.]+$/, '').slice(0, 100);
			await require('../../databases/sq_publico').transaction(async (transaction) => {
				const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQ), 0) + 1 seq FROM fotos_grade WHERE GRADE = :codigo', { codigo: g.codigo }, transaction);
				let valor = conteudo;
				if (cfg.modo === 'C' && cfg.acessivel) {
					const nome = nomeArquivoGrade(g.codigo, seq, EXTENSOES[mime] || '.jpg');
					fs.writeFileSync(path.join(cfg.pasta, nome), conteudo);
					gravado = nome;
					valor = nome;
				}
				await inserir('INSERT INTO fotos_grade (GRADE, SEQ, DESCRICAO, FOTO) VALUES (:codigo, :seq, :descricao, :foto)', { codigo: g.codigo, seq, descricao, foto: valor }, transaction);
				await fotosNasVariacoes(g.codigo, transaction);
			});
			await registrarFoto(req, g, '', descricao, 'Foto incluída');
			await require('../../services/integracao/anymarket/enfileirar').fotosGrade(g.codigo);
			await require('../../services/integracao/commerceplus/enfileirar').grade(g.codigo);
			await require('../../services/integracao/tray/enfileirar').grade(g.codigo);
			await require('../../services/integracao/wapstore/enfileirar').grade(g.codigo);
			res.json(await listarFotos(g.codigo));
		} catch (erro) {
			if (gravado && cfg) { try { fs.unlinkSync(path.join(cfg.pasta, gravado)); } catch (e) { /* já não existe */ } }
			erro500(res, erro);
		} finally {
			if (arquivo && arquivo.filepath) fs.unlink(arquivo.filepath, () => {});
		}
	});
};

async function renumerar(codigo, ordem, transaction) {
	await executar('UPDATE fotos_grade SET SEQ = SEQ + 100000 WHERE GRADE = :codigo', { codigo }, transaction);
	for (const [i, id] of ordem.entries()) await executar('UPDATE fotos_grade SET SEQ = :seq WHERE CODIGO = :id AND GRADE = :codigo', { seq: i + 1, id, codigo }, transaction);
	await fotosNasVariacoes(codigo, transaction);
}

module.exports.fotoOrdenar = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar as fotos de', 'Alterar (300.03)');
	try {
		const g = await gradeExistente(req, res);
		if (!g) return;
		const atuais = await listarFotos(g.codigo);
		const ordem = (Array.isArray(req.body && req.body.ordem) ? req.body.ordem : []).map(Number).filter((id) => atuais.some((f) => f.codigo === id));
		atuais.forEach((f) => { if (!ordem.includes(f.codigo)) ordem.push(f.codigo); });
		await require('../../databases/sq_publico').transaction((transaction) => renumerar(g.codigo, ordem, transaction));
		await require('../../services/integracao/anymarket/enfileirar').fotosGrade(g.codigo);
		await require('../../services/integracao/commerceplus/enfileirar').grade(g.codigo);
		await require('../../services/integracao/tray/enfileirar').grade(g.codigo);
		await require('../../services/integracao/wapstore/enfileirar').grade(g.codigo);
		res.json(await listarFotos(g.codigo));
	} catch (erro) { erro500(res, erro); }
};

module.exports.fotoRemover = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar as fotos de', 'Alterar (300.03)');
	try {
		const g = await gradeExistente(req, res);
		if (!g) return;
		const atuais = await listarFotos(g.codigo);
		const foto = atuais.find((f) => f.codigo === (Number(req.params.foto) || 0));
		if (!foto) return res.status(404).json({ message: 'Foto não encontrada.' });
		await require('../../databases/sq_publico').transaction(async (transaction) => {
			await executar('DELETE FROM fotos_grade WHERE CODIGO = :id AND GRADE = :codigo', { id: foto.codigo, codigo: g.codigo }, transaction);
			await renumerar(g.codigo, atuais.filter((f) => f.codigo !== foto.codigo).map((f) => f.codigo), transaction);
		});
		// O arquivo que o próprio cadastro gravou na pasta sai junto (as variações também deixam de usá-lo)
		if (foto.arquivo && arquivoDaGrade(foto.arquivo, g.codigo)) {
			const cfg = await fotos.configuracao();
			if (cfg.acessivel) { try { fs.unlinkSync(path.join(cfg.pasta, foto.arquivo)); } catch (e) { /* já não existe */ } }
		}
		await registrarFoto(req, g, foto.descricao, '', 'Foto removida');
		await require('../../services/integracao/anymarket/enfileirar').fotosGrade(g.codigo);
		await require('../../services/integracao/commerceplus/enfileirar').grade(g.codigo);
		await require('../../services/integracao/tray/enfileirar').grade(g.codigo);
		await require('../../services/integracao/wapstore/enfileirar').grade(g.codigo);
		res.json(await listarFotos(g.codigo));
	} catch (erro) { erro500(res, erro); }
};

module.exports.interno = { conferirCusto, conferirEdicoes, gravarPrecos, fotosNasVariacoes, listarFotos, situacaoFotos: async () => fotos.situacao(await fotos.configuracao()), texto };
