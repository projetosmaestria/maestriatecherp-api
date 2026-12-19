/*
 * Xkey Marketplace, etapa 6a — Mais ações > Xkey Marketplace dos cadastros, sem banco e sem rede:
 *   services/integracao/plug4market/anuncios.js         validar (SKU, canais, saldo, fotos), gravar pelo ID e pela diferença
 *   services/integracao/plug4market/categorias.js        validar, caminho, árvore em cache (repetidos), atualizar pela loja
 *                                                         simulada, conferir só o último nível
 *   services/integracao/plug4market/caracteristicas.js   validar, gravar só a empresa enviada
 *   controllers/integracao/plug4market_catalogo.js       403 com o caminho, 404, 422 com a lista e SKU de outro registro,
 *                                                         enviar: fila do desktop e envio na hora nas empresas da web (6b)
 * Rodar: npx jest test/geral/plug4market_catalogo.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, repl) => {
    executadas.push({ sql, repl });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => fn('TX')),
    query: jest.fn(async (sql, o = {}) => responder(sql, o.replacements || {})),
}));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1 || Number(f) === 2) }));
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn() }));
jest.mock('../../services/integracao/plug4market/fila', () => ({
    processar: jest.fn(async () => ({ processadas: 3, enviadas: 2, erros: 1, aguardando: 0, itens: [
        { id: 7, objeto: 'PRODUTO', id_objeto: 100, empresa: 2, ok: true, mensagem: 'cadastro enviado (A)' },
        { id: 8, objeto: 'ANUNCIO_PRODUTO', id_objeto: 100, empresa: 2, ok: true, nada: true, mensagem: 'nada' },
        { id: 9, objeto: 'FOTO_PRODUTO', id_objeto: 100, empresa: 2, ok: false, mensagem: 'Não enviado: fotos por FTP.' },
    ] })),
}));
jest.mock('../../services/integracao/plug4market/configuracao', () => ({
    ...jest.requireActual('../../services/integracao/plug4market/configuracao'),
    configuracao: jest.fn(async (e) => ({ empresaId: e, ativo: true, skuProduto: 'CODIGO', processadoPor: e === 2 ? 'WEB' : 'DESKTOP' })),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const anuncios = require('../../services/integracao/plug4market/anuncios');
const categorias = require('../../services/integracao/plug4market/categorias');
const caracteristicas = require('../../services/integracao/plug4market/caracteristicas');
const ctrl = require('../../controllers/integracao/plug4market_catalogo');
const sim = require('../../demo/plug4market_simulado');

function resposta() {
    const r = { statusCode: 200, corpo: null };
    r.status = (c) => { r.statusCode = c; return r; };
    r.json = (c) => { r.corpo = c; return r; };
    return r;
}
function baseComum() {
    regras.length = 0;
    executadas.length = 0;
    regras.push(
        [/FROM teste_principal\.integracao_plug4market i/, [
            { empresa: 1, integracao_id: 10, ativo: 1, web: 0, tabela: 5, nome: 'Loja Fictícia' },
            { empresa: 2, integracao_id: 20, ativo: 1, web: 1, tabela: 5, nome: 'Filial Fictícia' },
            { empresa: 3, integracao_id: 30, ativo: 1, web: 0, tabela: 5, nome: 'Não liberada' },
        ]],
        [/SELECT TRIM\(IFNULL\(CODIGO/, [{ v: '100' }]],
        [/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, (r) => (r.id === 100 ? [{ codigo: 100, descricao: 'Camiseta', descricao_ecommerce: '', ativo: 'S', grade: 0 }] : [])],
    );
}

describe('anuncios.validar', () => {
    const corpo = (anunciosLista, extra = {}) => ({ empresas: [{ empresa_id: 1, anuncios: anunciosLista }], ...extra });
    test('aceita anúncio completo e normaliza', () => {
        const r = anuncios.validar('produto', corpo([{ sku: 'CAM-01', descricao: 'Camiseta azul', tabela_preco_id: '5', prazo_adicional: '', saldo_fixo: '2,5', tipo_saldo: 'disponivel', ativo: 'S', ativo_painel: 'N', canais: [{ canal_id: 1, tabela_preco_id: 5, anuncio_ml: 'MLB123' }] }]), [1]);
        expect(r.erros).toEqual([]);
        expect(r.empresas[0].anuncios[0]).toMatchObject({ sku: 'CAM-01', tabela_preco_id: 5, prazo_adicional: 0, saldo_fixo: 2.5, tipo_saldo: 'DISPONIVEL', ativo_painel: 'N' });
        expect(r.empresas[0].anuncios[0].canais[0]).toMatchObject({ canal_id: 1, tabela_preco_id: 5, anuncio_ml: 'MLB123' });
    });
    test('lista todos os problemas', () => {
        const r = anuncios.validar('grade', corpo([
            { sku: 'A 1', prazo_adicional: 1000, saldo_fixo: -1, tipo_saldo: 'X', canais: [{ canal_id: 1 }, { canal_id: 1, tabela_preco_id: 2 }] },
            { sku: 'a 1' },
        ]), [1]);
        expect(r.erros.join('\n')).toMatch(/caracteres que a Xkey Marketplace não aceita/);
        expect(r.erros.join('\n')).toMatch(/prazo adicional/);
        expect(r.erros.join('\n')).toMatch(/saldo deve ser/);
        expect(r.erros.join('\n')).toMatch(/tipo de saldo inválido/);
        expect(r.erros.join('\n')).toMatch(/tabela de preços é obrigatória/);
        expect(r.erros.join('\n')).toMatch(/canal repetido/);
        expect(r.erros.join('\n')).toMatch(/repetido nesta empresa/);
    });
    test('empresa não liberada, fotos da grade e percentual acima de 100', () => {
        expect(anuncios.validar('produto', { empresas: [{ empresa_id: 3, anuncios: [] }] }, [1]).erros[0]).toMatch(/não liberada/);
        expect(anuncios.validar('grade', corpo([], { fotos: [{ codigo: 1, enviar: 'S' }] }), [1]).erros[0]).toMatch(/fotos da grade/);
        expect(anuncios.validar('produto', corpo([{ tipo_saldo: 'RESERVA_PERCENTUAL', saldo_fixo: 150 }]), [1]).erros[0]).toMatch(/0 a 100/);
    });
    test('SKU vazio é aceito (a integração gera)', () => {
        expect(anuncios.validar('produto', corpo([{ sku: '' }]), [1]).erros).toEqual([]);
    });
});

describe('anuncios.gravar', () => {
    beforeEach(baseComum);
    test('atualiza pelo ID, remove o que saiu e grava os canais pela diferença', async () => {
        regras.unshift(
            [/SELECT ID AS linha FROM teste_publico\.produto_plug4market_filial/, [{ linha: 1 }]],
            [/SELECT ID AS id FROM teste_publico\.produto_plug4market_anuncio WHERE PRODUTO_ID/, [{ id: 7 }, { id: 8 }]],
            [/SELECT ID AS id FROM teste_publico\.produto_plug4market_canais WHERE ANUNCIO_ID/, [{ id: 70 }, { id: 71 }]],
            [/INSERT INTO teste_publico\.produto_plug4market_anuncio/, [99]],
        );
        await anuncios.gravar('produto', 100, [{ empresa: 1, anuncios: [
            { id: 7, sku: 'A', descricao: 'x', tabela_preco_id: 5, prazo_adicional: 0, saldo_fixo: 0, tipo_saldo: 'SALDO_REAL', ativo: 'S', ativo_painel: 'S', canais: [{ id: 70, canal_id: 1, tabela_preco_id: 5, anuncio_ml: '' }, { id: null, canal_id: 2, tabela_preco_id: 5, anuncio_ml: '' }] },
            { id: null, sku: 'B', descricao: 'y', tabela_preco_id: 0, prazo_adicional: 0, saldo_fixo: 0, tipo_saldo: 'SALDO_REAL', ativo: 'S', ativo_painel: 'S', canais: [] },
        ] }], [{ codigo: 3, enviar: 'S' }], 'TX');
        const sqls = executadas.map((e) => e.sql.replace(/\s+/g, ' '));
        expect(sqls.some((s) => /DELETE FROM teste_publico\.produto_plug4market_anuncio WHERE ID IN/.test(s))).toBe(true);
        expect(executadas.find((e) => /DELETE FROM teste_publico\.produto_plug4market_anuncio/.test(e.sql)).repl.remover).toEqual([8]);
        expect(sqls.some((s) => /UPDATE teste_publico\.produto_plug4market_anuncio SET PLUG4MARKET_ID/.test(s))).toBe(true);
        expect(executadas.find((e) => /DELETE FROM teste_publico\.produto_plug4market_canais WHERE ID IN/.test(e.sql)).repl.sair).toEqual([71]);
        expect(sqls.filter((s) => /INSERT INTO teste_publico\.produto_plug4market_canais/.test(s)).length).toBe(1);
        expect(sqls.some((s) => /UPDATE teste_publico\.fotos_prod SET PLUG4MARKET/.test(s))).toBe(true);
        expect(sqls.some((s) => /INSERT INTO teste_publico\.produto_plug4market_filial/.test(s))).toBe(false);
    });
});

describe('categorias', () => {
    beforeEach(baseComum);
    test('validar: principal, repetida e empresa não liberada', () => {
        const r = categorias.validar({ principal: 'MLB 1', empresas: [{ empresa_id: 1, categorias: ['A', 'A'] }, { empresa_id: 9, categorias: [] }] }, [1]);
        expect(r.erros.join('\n')).toMatch(/categoria principal deve ser o código/);
        expect(r.erros.join('\n')).toMatch(/repetida/);
        expect(r.erros.join('\n')).toMatch(/não liberada/);
        expect(categorias.validar({}, [1]).erros[0]).toMatch(/Nada para gravar/);
    });
    test('árvore em cache sem as linhas repetidas do desktop e caminho legível', async () => {
        regras.unshift([/FROM teste_principal\.categoria_personalizada_p4m WHERE EMPRESA_ID/, [
            { id: 'c1', parent: '#', alternative_id: 'MODA', texto: 'Moda', filhos: 'S' },
            { id: 'c1', parent: '#', alternative_id: 'MODA', texto: 'Moda', filhos: 'S' },
            { id: 'c11', parent: 'c1', alternative_id: 'MODA-CAMISETAS', texto: 'Camisetas', filhos: 'N' },
        ]]);
        const nos = await categorias.arvore(1);
        expect(nos).toHaveLength(2);
        expect(categorias.caminho(nos, 'c11')).toBe('Moda -> Camisetas');
        const c = await categorias.conferir([{ empresa: 1, categorias: ['MODA', 'MODA-CAMISETAS', 'NAO-EXISTE'] }]);
        expect(c.erros.join('\n')).toMatch(/tem subcategorias/);
        expect(c.erros.join('\n')).toMatch(/NAO-EXISTE não está na lista/);
        expect(c.escolhidas.get(1)).toEqual([{ id: 'c11', alternative_id: 'MODA-CAMISETAS', descricao: 'Moda -> Camisetas' }]);
    });
    test('atualizar pela loja simulada troca o cache inteiro', async () => {
        const chamadas = [];
        const cliente = {
            chamar: async (m, caminho) => {
                chamadas.push(caminho);
                const id = caminho.split('/')[1];
                return sim.CATEGORIAS.filter((c) => c.parent === (id ? decodeURIComponent(id) : '#'));
            },
        };
        const nos = await categorias.atualizarArvore(1, cliente);
        expect(nos).toHaveLength(sim.CATEGORIAS.length);
        expect(chamadas).toEqual(['custom-categories', 'custom-categories/c1', 'custom-categories/c12', 'custom-categories/c2']);
        const sqls = executadas.map((e) => e.sql);
        expect(sqls.filter((s) => /DELETE FROM teste_principal\.categoria_personalizada_p4m/.test(s))).toHaveLength(1);
        expect(sqls.filter((s) => /INSERT INTO teste_principal\.categoria_personalizada_p4m/.test(s))).toHaveLength(sim.CATEGORIAS.length);
    });
});

describe('caracteristicas', () => {
    beforeEach(baseComum);
    test('validar: campo, valor de outra característica e código vazio (sai)', () => {
        const r = caracteristicas.validar({ campo: 'cor', empresas: [{ empresa_id: 1, codigos: [{ item: 1, codigo: '1001' }, { item: 2, codigo: '' }, { item: 9, codigo: 'x' }] }] }, [1], [1, 2]);
        expect(r.campo).toBe('COR');
        expect(r.erros).toEqual(['Empresa 1: o valor 9 não é desta característica.']);
        expect(r.empresas[0].codigos).toEqual([{ item: 1, codigo: '1001' }]);
        expect(caracteristicas.validar({ campo: 'COR_ERRADA' }, [1], []).erros[0]).toMatch(/Campo da variação inválido/);
    });
    test('gravar apaga só a empresa enviada', async () => {
        await caracteristicas.gravar(5, 'TAMANHO', [{ empresa: 1, codigos: [{ item: 1, codigo: '2001' }] }], 'TX');
        const del = executadas.find((e) => /DELETE FROM teste_publico\.item_caracte_grade_plug4market/.test(e.sql));
        expect(del.sql).toMatch(/EMPRESA_ID = :empresa/);
        expect(del.repl).toEqual({ id: 5, empresa: 1 });
    });
});

describe('controller', () => {
    beforeEach(() => { baseComum(); helper.verificarPermissao.mockImplementation(async () => true); auditoria.registrar.mockClear(); });
    test('403 com o caminho da permissão ao gravar', async () => {
        helper.verificarPermissao.mockImplementation(async () => false);
        const res = resposta();
        await ctrl.salvarAnuncios({ params: { tipo: 'produto', id: '100' }, body: {}, userId: 1 }, res);
        expect(res.statusCode).toBe(403);
        expect(res.corpo.message).toMatch(/1014\.03/);
        expect(res.corpo.message).toMatch(/433\.74/);
    });
    test('404 de tipo inválido e de registro inexistente', async () => {
        let res = resposta();
        await ctrl.anuncios({ params: { tipo: 'cliente', id: '1' }, userId: 1 }, res);
        expect(res.statusCode).toBe(404);
        res = resposta();
        await ctrl.anuncios({ params: { tipo: 'produto', id: '55' }, userId: 1 }, res);
        expect(res.statusCode).toBe(404);
    });
    test('GET: só empresas liberadas, com SKU sugerido e canais padrão', async () => {
        regras.unshift([/FROM teste_principal\.integracao_plug4market_canais c/, [{ integracao: 10, canal: 1 }]]);
        const res = resposta();
        await ctrl.anuncios({ params: { tipo: 'produto', id: '100' }, userId: 1 }, res);
        expect(res.statusCode).toBe(200);
        expect(res.corpo.empresas.map((e) => e.empresa_id)).toEqual([1, 2]);
        expect(res.corpo.empresas[0]).toMatchObject({ sku_sugerido: '100', canais_padrao: [1], processado_por: 'DESKTOP' });
        expect(res.corpo.empresas[1].processado_por).toBe('WEB');
    });
    test('PUT: 422 quando o SKU é de outro produto na mesma empresa', async () => {
        regras.unshift(
            [/FROM teste_publico\.produto_plug4market_anuncio a LEFT JOIN/, [{ registro: 200, sku: 'CAM-01', descricao: 'Boné' }]],
            [/FROM teste_publico\.padronizado_plug4market_anuncio a LEFT JOIN/, []],
        );
        const res = resposta();
        await ctrl.salvarAnuncios({ params: { tipo: 'produto', id: '100' }, body: { empresas: [{ empresa_id: 1, anuncios: [{ sku: 'CAM-01', canais: [] }] }] }, userId: 1 }, res);
        expect(res.statusCode).toBe(422);
        expect(res.corpo.message).toMatch(/o SKU CAM-01 já é do produto 200 \(Boné\)/);
        expect(auditoria.registrar).not.toHaveBeenCalled();
    });
    test('enviar (6b): empresa processada pela web põe na fila e envia na hora só as pendências do registro', async () => {
        const fila = require('../../services/integracao/plug4market/fila');
        regras.unshift(
            [/FROM teste_publico\.produto_plug4market_anuncio WHERE PRODUTO_ID = :id AND EMPRESA_ID IN/, [
                { id: 1, empresa: 2, sku: 'A', descricao: '', tabela_preco_id: 0, prazo_adicional: 0, saldo_fixo: 0, tipo_saldo: 'SALDO_REAL', ativo: 'S', ativo_painel: 'S' },
            ]],
            [/SELECT ID AS id FROM teste_principal\.pendencias_integracao WHERE API = 'PLUG4MARKET' AND EMPRESA_ID IN/, [{ id: 7 }, { id: 8 }, { id: 9 }]],
        );
        const res = resposta();
        await ctrl.enviar({ params: { tipo: 'produto', id: '100' }, userId: 1 }, res);
        expect(res.statusCode).toBe(200);
        const objetos = executadas.filter((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql)).map((e) => `${e.repl.objeto}:${e.repl.empresa}`);
        expect(objetos).toEqual(['PRODUTO:2', 'ANUNCIO_PRODUTO:2', 'FOTO_PRODUTO:2']);
        expect(fila.processar).toHaveBeenCalledWith(expect.objectContaining({ ids: [7, 8, 9], manual: true }));
        expect(res.corpo).toMatchObject({ empresas_web: [2], envio: { enviadas: 2, erros: 1 } });
        expect(res.corpo.envio.itens[2]).toMatchObject({ objeto: 'FOTO_PRODUTO', ok: false });
        expect(res.corpo.message).toMatch(/2 envio\(s\) feito\(s\) agora pelo SAX Web, 1 com erro/);
    });
    test('enviar: põe produto, anúncio e fotos na fila da empresa do desktop', async () => {
        regras.unshift([/FROM teste_publico\.produto_plug4market_anuncio WHERE PRODUTO_ID = :id AND EMPRESA_ID IN/, [
            { id: 1, empresa: 1, sku: 'A', descricao: '', tabela_preco_id: 0, prazo_adicional: 0, saldo_fixo: 0, tipo_saldo: 'SALDO_REAL', ativo: 'S', ativo_painel: 'S' },
        ]]);
        const res = resposta();
        await ctrl.enviar({ params: { tipo: 'produto', id: '100' }, userId: 1 }, res);
        expect(res.statusCode).toBe(200);
        const objetos = executadas.filter((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql)).map((e) => e.repl.objeto);
        expect(objetos).toEqual(['PRODUTO', 'ANUNCIO_PRODUTO', 'FOTO_PRODUTO']);
    });
});
