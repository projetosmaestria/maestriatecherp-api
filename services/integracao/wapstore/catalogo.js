const { QueryTypes } = require('sequelize');
const itens = require('./itens');

/*
 * Wapstore — cadastro na loja (decisão 12; uIntegracaoWapstore.pas): marcas, categorias (grupos e subgrupos),
 * características, grades, produtos e kits.
 *
 * Os códigos da loja ficam no próprio cadastro do SAX (WAPSTORE_ID de cad_pmar, cad_pgru, subgrupos, carac_grade,
 * itens_carac, grades, cad_prod e cad_padr), um só para todas as empresas, como no desktop.
 *
 * Categoria do produto e do kit: a marcada como principal na empresa (categoria_produto_wapstore e
 * categoria_padronizado_wapstore, PRINCIPAL = 'S'); as outras vão como adicionais. Sem a principal o cadastro NÃO é enviado e o
 * motivo aparece na fila (o desktop mandava a última lida, ou nenhuma). Grade: a do subgrupo ou, sem ela, a do grupo.
 *
 * Cadastro que já está na loja só é alterado com "Alterar os que já estão na loja"; na grade, sem essa opção, vai só o preço das
 * variações. Produto de grade marcada vai pela grade (produto 'c' com as variações em atributosSimples) e recebe o código dela.
 *
 * Diferenças do desktop: "já cadastrado na plataforma" é erro (contava como enviado, sem o código); as medidas das variações
 * vão preenchidas (iam 0); a descrição não é cortada; código de barras com quebra de linha não vai; cadastro sem resposta da
 * loja não é repetido sozinho, para não duplicar.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const m2 = () => require('../magento2/catalogo_dados');
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\0/g, '').trim();
const linha = (v, max = 250) => texto(v).replace(/[\u0000-\u001f\s]+/g, ' ').trim().slice(0, max);
const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const { ErroCatalogo, medida } = require('../tray/catalogo');

const definitivo = (mensagem) => new ErroCatalogo(mensagem, { definitivo: true });

/** Cadastra na loja e devolve o código. Sem resposta, a loja pode ter gravado: não repete sozinho. */
async function criar(http, caminho, corpo) {
    let r;
    try { r = await http.chamar('POST', caminho, { corpo }); } catch (erro) {
        if (erro.rede || erro.status >= 500) throw definitivo(`${erro.message} e o cadastro pode ter sido gravado na loja: confira no painel da Wapstore antes de reenviar (se estiver lá, informe o código da loja em Mais ações > Wapstore)`);
        if (/cadastrad/i.test(erro.mensagemLoja || '')) throw definitivo(`${erro.message}. Informe o código da loja em Mais ações > Wapstore para ligar ao que já existe`);
        throw erro;
    }
    const id = Number(r && (r.id || (r.data && r.data.id))) || 0;
    if (!id) throw definitivo('a loja não devolveu o código do cadastro: confira no painel da Wapstore antes de reenviar');
    return id;
}

// ------------------------------------------------------------------------------------------------- marcas, categorias e características

async function enviarMarca(conf, http, codigo) {
    const [m] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome, IFNULL(WAPSTORE_ID, 0) AS loja, IFNULL(ATIVO, 'S') AS ativo FROM ${B('publico')}.cad_pmar WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    if (!m || !m.nome) return nada('a marca não existe mais no MaestriaTech: nada a enviar');
    const nome = linha(m.nome);
    const corpo = { nome, titulo: nome, descricao: nome, ativo: m.ativo !== 'N' };
    if (Number(m.loja) > 0) {
        await http.chamar('PUT', `brands/${Number(m.loja)}`, { corpo });
        return { ok: true, mensagem: `marca ${nome} atualizada na loja (código ${m.loja})` };
    }
    const id = await criar(http, 'brands', corpo);
    await executar(`UPDATE ${B('publico')}.cad_pmar SET WAPSTORE_ID = :id WHERE CODIGO = :c`, { id, c: Number(m.codigo) });
    return { ok: true, id, mensagem: `marca ${nome} cadastrada na loja (código ${id})` };
}
async function marcaNaLoja(http, conf, codigo) {
    if (!Number(codigo)) return 0;
    const [m] = await consultar(`SELECT IFNULL(WAPSTORE_ID, 0) AS loja FROM ${B('publico')}.cad_pmar WHERE CODIGO = :c`, { c: Number(codigo) });
    if (!m) return 0;
    return Number(m.loja) || Number((await enviarMarca(conf, http, codigo)).id) || 0;
}

async function lerGrupo(codigo) {
    const [g] = await consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, IFNULL(WAPSTORE_ID, 0) AS loja FROM ${B('publico')}.cad_pgru WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return g || null;
}
async function lerSubgrupo({ id = 0, grupo = 0, codigo = 0 }) {
    const [s] = await consultar(`SELECT ID AS id, COD_GRUPO AS grupo, TRIM(DESCRICAO) AS nome, IFNULL(WAPSTORE_ID, 0) AS loja FROM ${B('publico')}.subgrupos WHERE ${id ? 'ID = :id' : 'COD_GRUPO = :grupo AND CODIGO = :codigo'} LIMIT 1`,
        { id: Number(id) || 0, grupo: Number(grupo) || 0, codigo: Number(codigo) || 0 });
    return s || null;
}
const corpoCategoria = (nome, pai = 1) => ({ nome: linha(nome), titulo: linha(nome), descricao: linha(nome), descricaoLonga: linha(nome), idCategoriaPai: Number(pai) || 1, ativo: true });

async function gravarCategoria(http, tabela, chave, reg, pai) {
    if (Number(reg.loja) > 0) { await http.chamar('PUT', `categories/${Number(reg.loja)}`, { corpo: corpoCategoria(reg.nome, pai) }); return Number(reg.loja); }
    const id = await criar(http, 'categories', corpoCategoria(reg.nome, pai));
    await executar(`UPDATE ${B('publico')}.${tabela} SET WAPSTORE_ID = :id WHERE ${chave} = :c`, { id, c: Number(chave === 'ID' ? reg.id : reg.codigo) });
    return id;
}
async function enviarGrupo(conf, http, codigo) {
    const g = await lerGrupo(codigo);
    if (!g || !g.nome) return nada('o grupo não existe mais no MaestriaTech: nada a enviar');
    const id = await gravarCategoria(http, 'cad_pgru', 'CODIGO', g, 1);
    return { ok: true, id, mensagem: `grupo ${g.nome} ${Number(g.loja) > 0 ? 'atualizado' : 'cadastrado'} na loja (categoria ${id})` };
}
async function enviarSubgrupo(conf, http, id) {
    const s = await lerSubgrupo({ id });
    if (!s || !s.nome) return nada('o subgrupo não existe mais no MaestriaTech: nada a enviar');
    const g = await lerGrupo(s.grupo);
    const pai = g ? Number(g.loja) || await gravarCategoria(http, 'cad_pgru', 'CODIGO', g, 1) : 1;
    const novo = await gravarCategoria(http, 'subgrupos', 'ID', s, pai);
    return { ok: true, id: novo, mensagem: `subgrupo ${s.nome} ${Number(s.loja) > 0 ? 'atualizado' : 'cadastrado'} na loja (categoria ${novo})` };
}

/** Característica da grade e os valores dela que ainda não estão na loja. */
async function enviarCaracteristica(conf, http, codigo) {
    const [c] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome, IFNULL(WAPSTORE_ID, 0) AS loja FROM ${B('publico')}.carac_grade WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    if (!c || !c.nome) return nada('a característica não existe mais no MaestriaTech: nada a enviar');
    let loja = Number(c.loja) || 0;
    if (!loja) {
        loja = await criar(http, 'attributes', { nome: linha(c.nome), unico: false });
        await executar(`UPDATE ${B('publico')}.carac_grade SET WAPSTORE_ID = :loja WHERE CODIGO = :c`, { loja, c: Number(c.codigo) });
    }
    const valores = await consultar(`SELECT CODIGO AS codigo, TRIM(VALOR) AS valor FROM ${B('publico')}.itens_carac WHERE CARAC = :c AND IFNULL(WAPSTORE_ID, 0) = 0 AND TRIM(IFNULL(ID_EXTERNO, '')) IN ('', '0') AND TRIM(IFNULL(VALOR, '')) <> '' ORDER BY ITEM, CODIGO`, { c: Number(c.codigo) });
    for (const v of valores) {
        const id = await criar(http, `attributes/${loja}/values`, { label: linha(v.valor) });
        await executar(`UPDATE ${B('publico')}.itens_carac SET WAPSTORE_ID = :id WHERE CODIGO = :c`, { id, c: Number(v.codigo) });
    }
    return { ok: true, id: loja, mensagem: `característica ${c.nome}${Number(c.loja) ? '' : ' cadastrada'} (código ${loja})${valores.length ? `; ${valores.length} valor(es) cadastrado(s)` : ''}` };
}

// ------------------------------------------------------------------------------------------------- leitura do item

/** Categorias da empresa: { principal, adicionais }. */
async function categorias(conf, tipo, codigo) {
    const [tabela, coluna] = tipo === 'padronizado' ? ['categoria_padronizado_wapstore', 'PADRONIZADO_ID'] : ['categoria_produto_wapstore', 'PRODUTO_ID'];
    const linhas = await consultar(`SELECT WAPSTORE_ID AS id, IFNULL(PRINCIPAL, 'N') AS principal FROM ${B('publico')}.${tabela} WHERE ${coluna} = :c AND EMPRESA_ID = :e AND WAPSTORE_ID > 0 ORDER BY ID`, { c: Number(codigo), e: conf.empresaId });
    const p = linhas.find((l) => l.principal === 'S');
    const principal = p ? Number(p.id) : 0;
    return { principal, adicionais: [...new Set(linhas.map((l) => Number(l.id)).filter((id) => id !== principal))] };
}

const ORIGEM = {
    produto: ['cad_prod', "IFNULL(o.CLASS_FISCAL, 0)", (c) => `SELECT VALOR AS valor, CARAC AS carac FROM ${B('publico')}.carac_prod WHERE PRODUTO = ${c}`],
    grade: ['grades', 'IFNULL(o.CLASS_FISCAL, 0)', (c) => `SELECT VALOR AS valor, CARAC AS carac FROM ${B('publico')}.caracteristicas_grade WHERE GRADE_ID = ${c}`],
    padronizado: ['cad_padr', 'IFNULL(o.CLASSIFICACAO_FISCAL_ID, 0)', (c) => `SELECT VALOR AS valor, CARACTERISTICA_ID AS carac FROM ${B('publico')}.caracteristica_padronizado WHERE PADRONIZADO_ID = ${c}`],
};

/** O que o corpo precisa de um produto, grade ou kit do SAX, ou null. */
async function lerItem(conf, tipo, codigo) {
    const [tabela, classificacao, sqlCarac] = ORIGEM[tipo];
    const kit = tipo === 'padronizado';
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, TRIM(o.DESCRICAO) AS descricao, CONVERT(o.DESCRICAO_ECOMMERCE USING utf8) AS ecommerce, o.INFORMACAO_HTML AS html, o.APLICACAO AS aplicacao,
            IFNULL(o.PESO, 0) AS peso, TRIM(IFNULL(o.NUM_FABRICANTE, '')) AS ean, IFNULL(o.${kit ? 'MARCA_ID' : 'MARCA'}, 0) AS marca, IFNULL(o.${kit ? 'GRUPO_ID' : 'GRUPO'}, 0) AS grupo,
            IFNULL(o.${kit ? 'SUBGRUPO_ID' : 'SUBGRUPO'}, 0) AS subgrupo, ${kit ? 'IFNULL(o.VALOR_TOTAL, 0)' : '0'} AS valor_total,
            (SELECT TRIM(cf.NCM) FROM ${B('publico')}.class_fiscal cf WHERE cf.CODIGO = ${classificacao} LIMIT 1) AS ncm
          FROM ${B('publico')}.${tabela} o WHERE o.CODIGO = :c`, { c: Number(codigo) || 0 });
    if (!l) return null;
    const caracs = [conf.caracteristicaAltura, conf.caracteristicaLargura, conf.caracteristicaComprimento].some(Boolean) ? await consultar(sqlCarac(Number(codigo))) : [];
    const valor = (c) => (c ? medida((caracs.find((x) => Number(x.carac) === Number(c)) || {}).valor) : 0);
    const nome = linha(l.ecommerce) || linha(l.descricao);
    // Código de barras com quebra de linha ou letras é lixo de digitação: a loja recusa o cadastro inteiro
    const ean = /^\d{8,14}$/.test(l.ean) ? l.ean : '';
    return {
        codigo: Number(l.codigo), nome, descricao: texto(conf.descricaoProduto === 'DESCRICAO_HTML' ? l.html : l.aplicacao).replace(/[\r\n]+/g, ' '), peso: r3(Number(l.peso) * conf.fatorPeso), ean,
        ncm: texto(l.ncm), marca: Number(l.marca) || 0, grupo: Number(l.grupo) || 0, subgrupo: Number(l.subgrupo) || 0, valorTotal: Number(l.valor_total) || 0,
        altura: valor(conf.caracteristicaAltura), largura: valor(conf.caracteristicaLargura), comprimento: valor(conf.caracteristicaComprimento),
    };
}

const dimensoes = (d) => ({ altura: d.altura, largura: d.largura, comprimento: d.comprimento, peso: d.peso });

/** Corpo do produto simples e da grade (puro). x: { lider, idLider, sku, ativo, categoria, adicionais, marca, precos, atributos }. */
function corpo(d, x) {
    const busca = d.nome.toLowerCase();
    return {
        idCategoria: String(x.categoria || 0), idMarca: String(x.marca || 0), tipoProduto: x.lider ? 'c' : 's', produtoLider: !!x.lider, idProdutoLider: x.lider ? 0 : String(x.idLider || 0),
        nome: d.nome, adicionalNome: d.nome, sku: x.sku, ativo: !!x.ativo, venda: true, ...(x.precos ? { precos: x.precos } : {}),
        descricaoCurta: d.nome, descricao: d.descricao, video: '', dimensoes: dimensoes(d), prazoProducao: 0, prazoFornecedor: 0, vendaSemEstoque: false,
        busca, googleDescription: busca, googleCondition: '', googleAgeGroup: '', googleGender: '', ncm: d.ncm, mpn: '', ean: d.ean, exclusivo: false,
        categoriasAdicionais: x.adicionais || [], landingPages: [], filtros: [], caracteristicas: {}, idAtributoUnico: 0, atributosSimples: x.atributos || [],
    };
}

/** Corpo do kit (puro). composicao: [{ id, quantidade }]; preco = null não manda o valor. */
function corpoKit(d, { sku, ativo, categoria, adicionais, marca, composicao, preco = null }) {
    const busca = d.nome.toLowerCase();
    return {
        idMarca: marca || 0, nome: d.nome, adicionalNome: d.nome, sku, ativo: !!ativo, venda: true, descricaoCurta: d.nome, descricao: d.descricao, idCategoria: categoria, categoriasAdicionais: adicionais || [],
        dimensoes: dimensoes(d), busca, googleDescription: busca, ncm: d.ncm, ean: d.ean, exclusivo: false,
        precos: { dadosDescontoVista: { descontoGeral: 0, descontoBoleto: 0, descontoPix: 0, descontoDeposito: 0, descontoCartao: 0 } },
        listaCompra: {
            venderProdutoIndisponivel: false, itens: composicao,
            ...(preco === null ? {} : { preco: { aplicacaoDesconto: 'lista', tipoDesconto: 'fixo', tipoPrecoProduto: 'default', valor: preco, descontoVista: 0 } }),
        },
    };
}

async function precosDe(conf, tipo, codigo) {
    const precos = require('./precos');
    precos.exigirTabela(conf);
    const ctx = tipo === 'grade' ? await require('../../precos').grade.contexto(codigo) : (await precos.contextoProdutos(conf, [codigo])).get(codigo);
    const c = precos.campos(conf, ctx);
    if (c.problema) throw definitivo(c.problema);
    return c.corpo;
}

// ------------------------------------------------------------------------------------------------- grade

const SEM_CATEGORIA = 'sem categoria principal da Wapstore nesta empresa: escolha em Mais ações > Wapstore';

/** GRADE: produto pai com as variações marcadas. opcoes.incluir: põe na loja mesmo sem "Alterar" (variação nova). */
async function enviarGrade(conf, http, codigo, { incluir = false } = {}) {
    const g = Number(codigo);
    if (!conf.integrarGrade) return nada('envio de grades desligado na integração');
    const a = (await itens.ler(conf, 'grade', [g])).get(g);
    if (!a) return nada('a grade não existe mais no MaestriaTech: nada a enviar');
    if (!a.integrar) return nada('grade desmarcada para a Wapstore: nada a enviar');
    const produtos = (await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g AND INTEGRAR_WAPSTORE = 'S' AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO`, { g })).map((l) => Number(l.c));
    const existente = a.wapstore > 0;
    const { empresaId } = conf;
    if (existente && !conf.alterarProduto && !incluir) {
        if (!conf.integrarPreco || !conf.integrarPrecoGrade) return nada('a grade já está na loja e a integração não altera os que já estão lá');
        if (produtos.length) await require('./fila').inserir(empresaId, 'PRECO_PRODUTO', produtos);
        return { ok: true, mensagem: `a grade já está na loja: preço de ${produtos.length} variação(ões) na fila` };
    }
    if (!produtos.length) throw definitivo('nenhuma variação da grade está marcada para a Wapstore');
    if (!existente && !a.sku) throw definitivo('sem Identificação 1 no cadastro da grade (é o SKU da loja)');
    // Valores da característica que ainda não têm código vão antes
    let lidos = await itens.ler(conf, 'produto', produtos);
    if ([...lidos.values()].some((p) => !p.atributo)) {
        const caracs = conf.caracteristicaTamanho ? [conf.caracteristicaTamanho] : (await consultar(`SELECT DISTINCT CARAC AS c FROM ${B('publico')}.itens_grade WHERE GRADE = :g`, { g })).map((l) => Number(l.c));
        if (caracs.length > 1) throw definitivo('a grade tem mais de uma característica: escolha na integração a característica usada nas variações');
        for (const c of caracs) await enviarCaracteristica(conf, http, c);
        lidos = await itens.ler(conf, 'produto', produtos);
    }
    const semCodigo = [...lidos.values()].filter((p) => !p.atributo).map((p) => p.codigo);
    if (semCodigo.length) throw definitivo(`o(s) produto(s) ${semCodigo.slice(0, 5).join(', ')} da grade não tem o valor da característica usada na loja`);
    const d = await lerItem(conf, 'grade', g);
    const s = d.subgrupo ? await lerSubgrupo({ grupo: d.grupo, codigo: d.subgrupo }) : null;
    const grupo = d.grupo ? await lerGrupo(d.grupo) : null;
    const categoria = Number((s && s.loja) || 0) || Number((grupo && grupo.loja) || 0);
    if (!categoria) throw definitivo('o grupo e o subgrupo da grade não têm o código da categoria na loja: envie o grupo ou informe o código no cadastro dele');
    const comPreco = conf.integrarPreco && (!existente || conf.integrarPrecoGrade);
    const atributos = [];
    for (const p of lidos.values()) {
        const dp = await lerItem(conf, 'produto', p.codigo);
        const pp = comPreco ? await precosDe(conf, 'produto', p.codigo) : null;
        atributos.push({ id: Number(p.atributo), sku: p.sku || String(p.codigo), ean: dp.ean, ...(pp ? { precos: { precoDe: pp.precoDe, precoPor: pp.precoPor, precoEspecial: pp.precoEspecial } } : {}), dimensoes: dimensoes(dp) });
    }
    const dados = corpo(d, {
        lider: true, sku: a.sku, ativo: a.ativo, categoria, marca: await marcaNaLoja(http, conf, d.marca), precos: comPreco ? await precosDe(conf, 'grade', g).catch((e) => { if (!e.definitivo) throw e; return null; }) : null, atributos,
    });
    let id = a.wapstore;
    if (existente) await http.chamar('PUT', `products/${id}`, { corpo: dados });
    else {
        id = await criar(http, 'products', dados);
        await executar(`UPDATE ${B('publico')}.grades SET WAPSTORE_ID = :id WHERE CODIGO = :g`, { id, g });
    }
    await executar(`UPDATE ${B('publico')}.cad_prod SET WAPSTORE_ID = :id WHERE CODIGO IN (:produtos) AND IFNULL(WAPSTORE_ID, 0) = 0`, { id, produtos });
    if (!existente || incluir) {
        const fila = require('./fila');
        if (conf.integrarEstoque) await fila.inserir(empresaId, 'ESTOQUE_PRODUTO', produtos);
        if (conf.integrarFoto) { await fila.inserir(empresaId, 'FOTO_GRADE', [g]); await fila.inserir(empresaId, 'FOTO_PRODUTO', produtos); }
    }
    return { ok: true, mensagem: `grade ${existente ? 'atualizada' : 'cadastrada'} na loja (código ${id}) com ${produtos.length} variação(ões)` };
}

// ------------------------------------------------------------------------------------------------- produto e kit

/** PRODUTO: produto simples, ou a grade dele quando ela é marcada para a loja. */
async function enviarProduto(conf, http, codigo) {
    const p = Number(codigo);
    const a = (await itens.ler(conf, 'produto', [p])).get(p);
    if (!a) return nada('o produto não existe mais no MaestriaTech: nada a enviar');
    if (!a.integrar) return nada('produto desmarcado para a Wapstore: nada a enviar');
    const grade = a.grade && conf.integrarGrade ? (await itens.ler(conf, 'grade', [a.grade])).get(a.grade) : null;
    if (grade && grade.integrar && (!a.wapstore || !grade.wapstore || a.wapstore === grade.wapstore)) {
        const r = await enviarGrade(conf, http, a.grade, { incluir: !a.wapstore });
        return r.nada ? r : { ...r, mensagem: `enviado pela grade ${a.grade}: ${r.mensagem}` };
    }
    const existente = a.wapstore > 0;
    if (existente && !conf.alterarProduto) return nada('o produto já está na loja e a integração não altera os que já estão lá');
    if (!a.sku) throw definitivo('sem Identificação 1 no cadastro do produto (é o SKU da loja)');
    const cat = await categorias(conf, 'produto', p);
    if (!cat.principal) throw definitivo(SEM_CATEGORIA);
    const d = await lerItem(conf, 'produto', p);
    const dados = corpo(d, {
        lider: false, idLider: grade ? grade.wapstore : 0, sku: a.sku, ativo: a.ativo, categoria: cat.principal, adicionais: cat.adicionais, marca: await marcaNaLoja(http, conf, d.marca),
        precos: conf.integrarPreco ? await precosDe(conf, 'produto', p) : null,
    });
    if (existente) {
        await http.chamar('PUT', `products/${a.wapstore}`, { corpo: dados });
        return { ok: true, mensagem: `produto atualizado na loja (código ${a.wapstore})` };
    }
    const id = await criar(http, 'products', dados);
    await executar(`UPDATE ${B('publico')}.cad_prod SET WAPSTORE_ID = :id WHERE CODIGO = :p`, { id, p });
    const fila = require('./fila');
    if (conf.integrarEstoque) await fila.inserir(conf.empresaId, 'ESTOQUE_PRODUTO', [p]);
    if (conf.integrarFoto) await fila.inserir(conf.empresaId, 'FOTO_PRODUTO', [p]);
    return { ok: true, mensagem: `produto cadastrado na loja (código ${id})` };
}

/** PADRONIZADO: kit (lista de compra da loja). */
async function enviarKit(conf, http, codigo) {
    const k = Number(codigo);
    const a = (await itens.ler(conf, 'padronizado', [k])).get(k);
    if (!a) return nada('o kit não existe mais no MaestriaTech: nada a enviar');
    if (!a.integrar) return nada('kit desmarcado para a Wapstore: nada a enviar');
    const existente = a.wapstore > 0;
    if (existente && !conf.alterarProduto) return nada('o kit já está na loja e a integração não altera os que já estão lá');
    if (!existente && !a.sku) throw definitivo('sem Identificação 1 no cadastro do kit (é o SKU da loja)');
    const cat = await categorias(conf, 'padronizado', k);
    if (!cat.principal) throw definitivo(SEM_CATEGORIA);
    const filhos = await consultar(`SELECT i.PROD_SERV AS produto, SUM(i.QUANTIDADE) AS quantidade, TRIM(p.DESCRICAO) AS nome, IFNULL(p.WAPSTORE_ID, 0) AS loja FROM ${B('publico')}.ite_padr i
          LEFT JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PROD_SERV WHERE i.PADRONIZADO = :k AND i.PROD_SERV > 0 GROUP BY i.PROD_SERV, p.DESCRICAO, p.WAPSTORE_ID ORDER BY MIN(i.SEQ)`, { k });
    if (!filhos.length) throw definitivo('o kit não tem produtos no cadastro de serviços padronizados');
    const fora = filhos.filter((f) => !Number(f.loja));
    if (fora.length) throw new ErroCatalogo(`produto(s) do kit ainda fora da loja: ${fora.slice(0, 5).map((f) => `${f.produto} ${f.nome || ''}`.trim()).join('; ')}`);
    const quebrados = filhos.filter((f) => !(Number(f.quantidade) >= 1) || Number(f.quantidade) % 1 !== 0);
    if (quebrados.length) throw definitivo(`a loja só aceita quantidade inteira nos itens do kit: ${quebrados.slice(0, 5).map((f) => f.produto).join(', ')}`);
    const d = await lerItem(conf, 'padronizado', k);
    const comPreco = !existente || conf.integrarPrecoKit;
    if (comPreco && !(d.valorTotal > 0)) throw definitivo('o valor total do kit está zerado no cadastro');
    const dados = corpoKit(d, {
        sku: a.sku, ativo: a.ativo, categoria: cat.principal, adicionais: cat.adicionais, marca: await marcaNaLoja(http, conf, d.marca),
        composicao: filhos.map((f) => ({ id: Number(f.loja), quantidade: Number(f.quantidade) })), preco: comPreco ? Math.round(d.valorTotal * 100) / 100 : null,
    });
    if (existente) {
        await http.chamar('PUT', `products-list/${a.wapstore}`, { corpo: dados });
        return { ok: true, mensagem: `kit atualizado na loja (código ${a.wapstore})` };
    }
    const id = await criar(http, 'products-list', dados);
    await executar(`UPDATE ${B('publico')}.cad_padr SET WAPSTORE_ID = :id WHERE CODIGO = :k`, { id, k });
    if (conf.integrarFoto) await require('./fila').inserir(conf.empresaId, 'FOTO_PADRONIZADO', [k]);
    return { ok: true, mensagem: `kit cadastrado na loja (código ${id})` };
}

module.exports = {
    enviarMarca, enviarGrupo, enviarSubgrupo, enviarCaracteristica, enviarGrade, enviarProduto, enviarKit, categorias, lerItem, corpo, corpoKit, corpoCategoria, criar, ErroCatalogo, SEM_CATEGORIA,
};
