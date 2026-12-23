const { QueryTypes } = require('sequelize');
const anuncios = require('./anuncios');

/*
 * Tray — cadastro na loja: grupos, subgrupos, grades e produtos (decisão 14; uIntegracaoTray.pas).
 *
 * Categorias (GRUPO_PRODUTO, SUBGRUPO_PRODUTO): POST ou PUT /categories; o código volta para cad_pgru.TRAY_ID e
 * subgrupos.TRAY_ID (um só por cadastro, como no desktop). O subgrupo cria o grupo antes, se ele ainda não estiver na loja.
 *
 * Grade (GRADE): o produto pai (POST/PUT /products), sem estoque; o código vai para grade_tray_ids. Grade nova põe as
 * variações marcadas e as fotos na fila.
 *
 * Produto (PRODUTO): com código na loja é alterado (PUT), sem código é cadastrado (POST) e o código é gravado. Produto de
 * grade ligada à loja é variação (POST/PUT /products/variants, com o código do pai e as características em Sku). Nome e
 * descrições só vão no cadastro novo ou com "Alterar as descrições" ligado; preço e estoque, no cadastro novo ou com o envio
 * deles ligado.
 *
 * Diferenças do desktop: "disponível" segue o "ativo na loja" (ia sempre 1); largura e comprimento no campo certo (iam
 * trocados); produto sem grupo ligado não perde a categoria que tem na loja (ia 0); saldo fixo e margem valem também aqui;
 * cadastro sem resposta da loja não é repetido sozinho, para não duplicar o anúncio.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const m2 = () => require('../magento2/catalogo_dados');
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const nada = (mensagem) => ({ ok: true, nada: true, mensagem });

class ErroCatalogo extends Error {
    constructor(mensagem, { definitivo = false } = {}) { super(mensagem); this.definitivo = definitivo; }
}

/** Medida da característica ("12,5 cm" → 12.5). */
function medida(v) {
    const t = texto(v).replace(/[^\d,.]/g, '');
    return r2(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}

/** Cadastra na loja e devolve o código. Sem resposta, a loja pode ter gravado: não repete sozinho. */
async function criar(http, caminho, corpo) {
    let r;
    try { r = await http.chamar('POST', caminho, { corpo }); } catch (erro) {
        if (erro.rede) throw new ErroCatalogo(`${erro.message} e o cadastro pode ter sido gravado na loja: confira no painel da Tray antes de reenviar (se estiver lá, informe o código no vínculo)`, { definitivo: true });
        throw erro;
    }
    const id = Number(r && (r.id || (r.Product && r.Product.id) || (r.Category && r.Category.id) || (r.Variant && r.Variant.id))) || 0;
    if (!id) throw new ErroCatalogo('a loja não devolveu o código do cadastro: confira no painel da Tray antes de reenviar', { definitivo: true });
    return id;
}

// ------------------------------------------------------------------------------------------------- categorias

async function lerGrupo(codigo) {
    const [g] = await consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(IFNULL(NOME_REDUZIDO, '')) AS reduzido, IFNULL(TRAY_ID, 0) AS tray, IFNULL(NO_SITE, 'N') AS site FROM ${B('publico')}.cad_pgru WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return g || null;
}
async function lerSubgrupo({ id = 0, grupo = 0, codigo = 0 }) {
    const [s] = await consultar(`SELECT ID AS id, COD_GRUPO AS grupo, TRIM(DESCRICAO) AS nome, TRIM(IFNULL(DESCRICAO_REDUZIDA, '')) AS reduzido, IFNULL(TRAY_ID, 0) AS tray, IFNULL(NO_SITE, 'N') AS site
        FROM ${B('publico')}.subgrupos WHERE ${id ? 'ID = :id' : 'COD_GRUPO = :grupo AND CODIGO = :codigo'} LIMIT 1`, { id: Number(id) || 0, grupo: Number(grupo) || 0, codigo: Number(codigo) || 0 });
    return s || null;
}

/** Corpo de /categories (puro). */
const corpoCategoria = (c, pai = 0) => ({ Category: { name: c.nome.slice(0, 255), description: c.nome, small_description: c.reduzido || c.nome, ...(pai ? { parent_id: Number(pai) } : {}) } });

async function gravarGrupo(http, g) {
    if (Number(g.tray) > 0) { await http.chamar('PUT', `categories/${Number(g.tray)}`, { corpo: corpoCategoria(g) }); return Number(g.tray); }
    const id = await criar(http, 'categories', corpoCategoria(g));
    await executar(`UPDATE ${B('publico')}.cad_pgru SET TRAY_ID = :id WHERE CODIGO = :c`, { id, c: Number(g.codigo) });
    return id;
}

/** Código do grupo na loja, criando-o se for para o site. 0 = não vai para a loja. */
async function garantirGrupo(http, g) {
    if (!g) return 0;
    if (Number(g.tray) > 0) return Number(g.tray);
    return g.site === 'S' && g.nome ? gravarGrupo(http, g) : 0;
}

async function gravarSubgrupo(http, s) {
    const pai = await garantirGrupo(http, await lerGrupo(s.grupo));
    if (Number(s.tray) > 0) { await http.chamar('PUT', `categories/${Number(s.tray)}`, { corpo: corpoCategoria(s, pai) }); return Number(s.tray); }
    const id = await criar(http, 'categories', corpoCategoria(s, pai));
    await executar(`UPDATE ${B('publico')}.subgrupos SET TRAY_ID = :id WHERE ID = :c`, { id, c: Number(s.id) });
    return id;
}

async function enviarGrupo(conf, http, codigo) {
    const g = await lerGrupo(codigo);
    if (!g || !g.nome) return nada('o grupo não existe mais no MaestriaTech: nada a enviar');
    const id = await gravarGrupo(http, g);
    return { ok: true, mensagem: `grupo ${g.nome} ${Number(g.tray) > 0 ? 'atualizado' : 'cadastrado'} na loja (código ${id})` };
}
async function enviarSubgrupo(conf, http, id) {
    const s = await lerSubgrupo({ id });
    if (!s || !s.nome) return nada('o subgrupo não existe mais no MaestriaTech: nada a enviar');
    const novo = await gravarSubgrupo(http, s);
    return { ok: true, mensagem: `subgrupo ${s.nome} ${Number(s.tray) > 0 ? 'atualizado' : 'cadastrado'} na loja (código ${novo})` };
}

/** Categoria do produto na loja: a do subgrupo; sem ela, a do grupo. 0 = sem categoria (o campo não vai). */
async function categoriaDo(http, item) {
    const s = item.grupo && item.subgrupo ? await lerSubgrupo({ grupo: item.grupo, codigo: item.subgrupo }) : null;
    if (s && Number(s.tray) > 0) return Number(s.tray);
    if (s && s.site === 'S' && s.nome) return gravarSubgrupo(http, s);
    return garantirGrupo(http, item.grupo ? await lerGrupo(item.grupo) : null);
}

// ------------------------------------------------------------------------------------------------- produto e grade

/** Produto ou grade do SAX com o que o corpo precisa, ou null. */
async function lerItem(conf, tipo, codigo) {
    const dados = m2();
    const item = tipo === 'grade' ? await dados.grade(codigo) : await dados.produto(codigo);
    if (!item) return null;
    const [x] = await consultar(`SELECT TRIM(IFNULL(OUTRO_COD, '')) AS referencia FROM ${B('publico')}.${tipo === 'grade' ? 'grades' : 'cad_prod'} WHERE CODIGO = :c`, { c: Number(codigo) });
    const caracteristica = async (carac) => {
        if (!carac) return 0;
        if (tipo === 'produto') return medida(await dados.caracteristicaProduto(codigo, carac));
        const [l] = await consultar(`SELECT VALOR AS valor FROM ${B('publico')}.caracteristicas_grade WHERE GRADE_ID = :g AND CARAC = :c LIMIT 1`, { g: Number(codigo), c: carac });
        return medida(l && l.valor);
    };
    const marca = item.marca ? await dados.marca(item.marca) : null;
    const variacao = tipo === 'produto' && item.grade ? (await dados.valoresGrade(item.grade)).filter((v) => v.produto === item.codigo && v.descricao && v.valor) : [];
    return {
        ...item, referencia: texto(x && x.referencia), marca: marca ? marca.descricao : '', variacao, altura: await caracteristica(conf.caracteristicaAltura),
        largura: await caracteristica(conf.caracteristicaLargura), comprimento: await caracteristica(conf.caracteristicaComprimento),
    };
}

/**
 * Campos do anúncio (puro). o: { novo, variacao, preco (precos.campos ou null), estoque (número ou null), categoria, ativo, descricoes }.
 */
function corpo(conf, d, { novo, variacao, preco = null, estoque = null, categoria = 0, ativo = true }) {
    const c = {
        ean: d.num_fabricante, reference: d.referencia, weight: Math.trunc((Number(d.peso) || 0) * conf.fatorPeso + 1e-6),
        height: d.altura, width: d.largura, length: d.comprimento, ...(preco || {}), ...(estoque === null ? {} : { stock: estoque }),
    };
    if (variacao) {
        if (d.variacao.length) c.Sku = d.variacao.map((v) => ({ type: v.descricao, value: v.valor }));
        return c;
    }
    Object.assign(c, { available: ativo ? 1 : 0, brand: d.marca, ...(categoria ? { category_id: categoria } : {}) });
    if (novo || conf.integrarDescricao) {
        c.name = (d.descricao_ecommerce || d.descricao).replace(/\s+/g, ' ').slice(0, 300);
        c.description = d.html;
        c.description_small = d.descricao;
    }
    return c;
}

async function precoDo(conf, tipo, codigo) {
    const precos = require('./precos');
    precos.exigirTabela(conf);
    const ctx = tipo === 'grade' ? await require('../../precos').grade.contexto(codigo) : (await precos.contextoProdutos(conf, [codigo])).get(codigo);
    const m = precos.montar(ctx, conf.tabelaPrecoProduto);
    if (m.problema) throw new ErroCatalogo(m.problema, { definitivo: true });
    return precos.campos(m);
}

/** Grava o código novo do anúncio e o "integrado". Linha que não existe nasce com o que a grade tem (como o desktop). */
async function gravarCodigo(conf, tipo, codigo, id, grade = 0) {
    const t = anuncios.TIPOS[tipo];
    const repl = { c: codigo, e: conf.empresaId, id, g: grade };
    await executar(`INSERT IGNORE INTO ${B('publico')}.${t.tabela}_ids (${t.coluna}, TRAY_ID, EMPRESA_ID) VALUES (:c, :id, :e)`, repl);
    const [r] = await db().query(`UPDATE ${B('publico')}.${t.tabela}_filial SET INTEGRADO = 'S', TRAY_ID = IF(IFNULL(TRAY_ID, 0) > 0, TRAY_ID, :id) WHERE ${t.coluna} = :c AND EMPRESA_ID = :e`,
        { replacements: repl, type: QueryTypes.RAW });
    if (tipo !== 'produto' || Number(r && r.affectedRows) > 0) return;
    await executar(`INSERT IGNORE INTO ${B('publico')}.produto_tray_filial (PRODUTO_ID, EMPRESA_ID, TRAY_ID, INTEGRAR_TRAY, TRAY_ATIVO, INTEGRADO, VALOR_SALDO_FIXO_TRAY, SALDO_DISPONIVEL_TRAY, MARGEM_SEGURANCA)
        SELECT :c, :e, :id, IFNULL(MAX(INTEGRAR_TRAY), 'S'), IFNULL(MAX(TRAY_ATIVO), 'S'), 'S', MAX(VALOR_SALDO_FIXO_TRAY), IFNULL(MAX(SALDO_DISPONIVEL_TRAY), 'CALCULADO'), IFNULL(MAX(MARGEM_SEGURANCA), 0)
          FROM ${B('publico')}.grade_tray_filial WHERE GRADE_ID = :g AND EMPRESA_ID = :e`, repl);
}

const SEM_CODIGO = 'já foi cadastrado na loja, mas está sem o código dela: informe o código no vínculo com a Tray';

/** GRADE: produto pai. Devolve { ok, nada?, codigos, mensagem }. */
async function enviarGrade(conf, http, codigo, opcoes = {}) {
    const a = (await anuncios.ler(conf.empresaId, 'grade', [codigo])).get(Number(codigo));
    if (!a || !a.integrar) return { ...nada('grade desmarcada para a Tray nesta empresa: nada a enviar'), codigos: [] };
    const d = await (opcoes.lerItem || lerItem)(conf, 'grade', Number(codigo));
    if (!d) return { ...nada('a grade não existe mais no MaestriaTech: nada a enviar'), codigos: [] };
    if (!a.codigos.length && a.agrupador) a.codigos = [a.agrupador];
    const novo = !a.codigos.length;
    if (novo && a.integrado) throw new ErroCatalogo(`a grade ${codigo} ${SEM_CODIGO}`, { definitivo: true });
    const preco = novo || conf.integrarPreco ? await precoDo(conf, 'grade', Number(codigo)) : null;
    const dados = corpo(conf, d, { novo, variacao: false, preco, categoria: await categoriaDo(http, d), ativo: a.ativo });
    if (!novo) {
        const alvos = a.codigos.map((id) => ({ id, variacao: false, tipo: a.tipo === 'REFERENCIA' ? 'REFERENCIA' : 'TRAY_ID' }));
        const falhas = await anuncios.alterarTodos(http, alvos, dados, 'a grade');
        return falhas.length ? { ok: false, codigos: a.codigos, mensagem: `Não enviado: ${falhas.join('; ')}` } : { ok: true, codigos: a.codigos, mensagem: `grade atualizada na loja (código ${a.codigos.join(', ')})` };
    }
    const id = await criar(http, 'products', { Product: dados });
    await gravarCodigo(conf, 'grade', Number(codigo), id);
    const fila = require('./fila');
    const variacoes = (await consultar(`SELECT p.CODIGO AS c FROM ${B('publico')}.cad_prod p LEFT JOIN ${B('publico')}.produto_tray_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = :e
        WHERE p.GRADE = :g AND IFNULL(p.ATIVO, 'S') <> 'N' AND IFNULL(f.INTEGRAR_TRAY, 'S') = 'S'`, { g: Number(codigo), e: conf.empresaId })).map((l) => Number(l.c));
    await fila.inserir(conf.empresaId, 'PRODUTO', variacoes);
    if (conf.integrarFoto) await fila.inserir(conf.empresaId, 'FOTO_GRADE', [Number(codigo)]);
    return { ok: true, codigos: [String(id)], mensagem: `grade cadastrada na loja (código ${id})${variacoes.length ? `; ${variacoes.length} variação(ões) na fila` : ''}` };
}

/** PRODUTO: produto simples ou variação. Devolve { ok, nada?, definitivo?, mensagem }. */
async function enviarProduto(conf, http, codigo, opcoes = {}) {
    const estoque = require('./estoque');
    const produto = Number(codigo);
    const a = (await anuncios.ler(conf.empresaId, 'produto', [produto], { todos: true })).get(produto);
    if (!a) return nada('o produto não existe mais no MaestriaTech: nada a enviar');
    let grade = a.grade ? (await anuncios.ler(conf.empresaId, 'grade', [a.grade])).get(a.grade) : null;
    // Variação nova de grade marcada ainda não tem linha própria: vale a marcação da grade
    if (a.temLinha ? !a.integrar : !grade) return nada('produto desmarcado para a Tray nesta empresa: nada a enviar');
    if (!a.temLinha) Object.assign(a, { ativo: grade.ativo, fixo: grade.fixo, valorFixo: grade.valorFixo, margem: grade.margem });
    const d = await (opcoes.lerItem || lerItem)(conf, 'produto', produto);
    if (!d) return nada('o produto não existe mais no MaestriaTech: nada a enviar');
    const novo = !a.codigos.length;
    if (novo && a.integrado) throw new ErroCatalogo(`o produto ${produto} ${SEM_CODIGO}`, { definitivo: true });
    let pai = a.agrupador;
    if (novo && grade) {
        if (!grade.codigos.length) {
            const g = await enviarGrade(conf, http, a.grade, opcoes);
            if (!g.ok) return { ok: false, mensagem: `Não enviado: a grade ${a.grade} não foi cadastrada na loja (${g.mensagem.replace(/^Não enviado: /, '')})` };
            grade = { ...grade, codigos: g.codigos };
        }
        pai = pai && grade.codigos.includes(pai) ? pai : grade.codigos[0] || '';
    }
    const variacao = novo ? a.tipo === 'VARIACAO_ID' || !!grade : a.alvos.some((x) => x.variacao);
    if (novo && variacao && !pai) throw new ErroCatalogo('a variação não tem o código do produto pai na loja: marque a grade para a Tray ou informe o código agrupador no vínculo', { definitivo: true });
    const preco = novo || conf.integrarPreco ? await precoDo(conf, 'produto', produto) : null;
    const saldo = novo || conf.integrarEstoque ? await estoque.quantidadeDe(conf, a, a.fixo ? [] : await estoque.setoresDa(conf)) : null;
    const dados = corpo(conf, d, { novo, variacao, preco, estoque: saldo, categoria: variacao ? 0 : await categoriaDo(http, d), ativo: a.ativo });
    if (!novo) {
        const falhas = await anuncios.alterarTodos(http, a.alvos, dados, 'o produto');
        return falhas.length ? { ok: false, mensagem: `Não enviado: ${falhas.join('; ')}` } : { ok: true, mensagem: `${variacao ? 'variação atualizada' : 'produto atualizado'} na loja (código ${a.codigos.join(', ')})` };
    }
    const id = variacao ? await criar(http, 'products/variants', { product_id: Number(pai) || pai, ...dados }) : await criar(http, 'products', { Product: dados });
    await gravarCodigo(conf, 'produto', produto, id, a.grade);
    if (conf.integrarFoto) await require('./fila').inserir(conf.empresaId, 'FOTO_PRODUTO', [produto]);
    return { ok: true, mensagem: `${variacao ? 'variação cadastrada' : 'produto cadastrado'} na loja (código ${id})` };
}

module.exports = { enviarGrupo, enviarSubgrupo, enviarGrade, enviarProduto, categoriaDo, corpo, corpoCategoria, lerItem, medida, ErroCatalogo };
