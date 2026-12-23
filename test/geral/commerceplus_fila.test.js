/*
 * Commerceplus (sem banco; a loja e o FTP são o simulador demo/commerceplus_simulado.js em porta aleatória de 127.0.0.1):
 * cliente HTTP (acesso, 407, recusa com HTTP 200), estoque, preço, cadastro do produto (SKU existente), fotos e FTP (com e
 * sem TLS), fila, gancho do preço, vínculos, ligações, leitura e conversão dos pedidos, pagamento, nota, XML e rastreio e
 * as rotas da fila e dos vínculos.
 * Rodar: npx jest test/geral/commerceplus_fila.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, o = {}) => {
    executadas.push({ sql, repl: o.replacements || {}, transaction: o.transaction });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: async () => {} })),
    query: jest.fn(async (sql, o = {}) => responder(sql, o)),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../services/integracao/commerceplus/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const http = require('../../services/integracao/commerceplus/cliente_http');
const estoque = require('../../services/integracao/commerceplus/estoque');
const precos = require('../../services/integracao/commerceplus/precos');
const fila = require('../../services/integracao/commerceplus/fila');
const vinculos = require('../../services/integracao/commerceplus/vinculos');
const pagamento = require('../../services/integracao/commerceplus/pagamento');
const conversao = require('../../services/integracao/commerceplus/conversao');
const pedidos = require('../../services/integracao/commerceplus/pedidos');
const catalogo = require('../../services/integracao/commerceplus/catalogo');
const fotos = require('../../services/integracao/commerceplus/fotos');
const ftp = require('../../services/integracao/commerceplus/ftp');
const retorno = require('../../services/integracao/commerceplus/retorno');
const ligacoes = require('../../services/integracao/commerceplus/ligacoes');
const extensoes = require('../../services/precos/extensoes');
const ctl = require('../../controllers/integracao/commerceplus_fila');
const simulador = require('../../demo/commerceplus_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, usuario: simulador.USUARIO, senha: simulador.SENHA,
    calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', integrarEstoque: true, integrarPreco: true, integrarProduto: true, tabelaPrecoProduto: 1,
    sincronizarPedidos: true, sincronizarOrcamentos: true, enviarXml: false, mpn: 'IDENTIFICACAO_1', ...extra,
});
const cliente = (c, extra = {}) => http.criarCliente(c, { esperar: jest.fn(), pausaMs: 0, env: {}, ...extra });
const estado = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const controle = (rota, corpo = {}) => fetch(`http://127.0.0.1:${porta}/_simulador/${rota}`, { method: 'POST', body: JSON.stringify(corpo) });
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});

beforeEach(async () => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await controle('reiniciar');
});

describe('Cliente HTTP', () => {
    test('endereço externo sem liberação no servidor não é chamado (local sempre é)', async () => {
        const buscar = jest.fn();
        await expect(cliente(conf({ urlBase: 'https://loja-externa.exemplo.com.br' }), { fetch: buscar }).chamar('GET', 'v1/pedidos')).rejects.toMatchObject({ desligado: true });
        expect(buscar).not.toHaveBeenCalled();
    });
    test('407 espera 31 segundos e repete; acesso errado não expõe a senha', async () => {
        await controle('config', { falhar407: 1 });
        const esperar = jest.fn();
        expect(await cliente(conf(), { esperar }).chamar('GET', 'v1/pedidos/9001')).toMatchObject({ idpedido: '9001' });
        expect(esperar).toHaveBeenCalledWith(31000);
        const erro = await cliente(conf({ senha: 'outra-senha' })).chamar('GET', 'v1/pedidos').catch((e) => e);
        expect(erro.message).toMatch(/usuário e a senha/);
        expect(erro.message).not.toMatch(/outra-senha/);
    });
    test('gravação recusada com HTTP 200 é erro; erro 500 em gravação não é repetido', async () => {
        expect(http.conferirGravacao({ message: 'sucesso' })).toBe('');
        expect(http.conferirGravacao({ error: 'true', message: 'SKU inválido' })).toBe('SKU inválido');
        await expect(cliente(conf()).chamar('PUT', 'v1/estoques', { corpo: [{ sku: 'NAO-EXISTE', quantity: '1' }] })).rejects.toMatchObject({ recusado: true });
        await controle('config', { falhar500: 1 });
        const antes = chamadas().length;
        await expect(cliente(conf()).chamar('PUT', 'v1/estoques', { corpo: [{ sku: 'CP-1001', quantity: '1' }] })).rejects.toMatchObject({ status: 500 });
        expect(chamadas().length - antes).toBe(1);
    });
});

describe('Estoque', () => {
    test('"Estoque atual" usa o saldo do setor, não a fórmula customizada (defeito do desktop); customizada vazia é erro', () => {
        expect(estoque.formulaDoCalculo(conf({ formulaEstoque: 'funProdVenda' }))).toBe('funEstoqueAtual');
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_REAL' }))).toBeNull();
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO', formulaEstoque: '+funEstoqueAtual' }))).toBe('+funEstoqueAtual');
        expect(() => estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO' }))).toThrow(/fórmula/);
    });
    test('soma os setores, trunca, negativo vira 0 e manda um SKU por vez no formato da loja', async () => {
        const ligados = new Map([[101, { ids: ['CP-1001', 'CP-1002'] }], [102, { ids: ['CP-1003'] }]]);
        const estoqueReal = jest.fn(async (p, s) => (p === 101 ? (s === 1 ? 3.7 : 2) : -5));
        const r = await estoque.enviar(conf(), cliente(conf()), [101, 102, 103], { setores: [1, 2], ligados, estoqueReal });
        expect(estado().produtos).toEqual({ 'CP-1001': { quantity: '5' }, 'CP-1002': { quantity: '5' }, 'CP-1003': { quantity: '0' } });
        expect(r.get(103)).toMatchObject({ ok: true, nada: true });
        expect(chamadas().filter((c) => c.metodo === 'PUT' && c.rota === 'v1/estoques')).toHaveLength(3);
        expect(estoqueReal).toHaveBeenCalledWith(101, 1, 1, 'S', 'funEstoqueAtual');
    });
    test('sem setor na integração: erro de configuração (não zera a loja)', async () => {
        await expect(estoque.enviar(conf(), cliente(conf()), [101], { setores: [] })).rejects.toMatchObject({ configuracao: true });
        expect(chamadas()).toHaveLength(0);
    });
    test('SKU que a loja não tem é erro e não impede os outros códigos', async () => {
        const r = await estoque.enviar(conf(), cliente(conf()), [101], { setores: [1], ligados: new Map([[101, { ids: ['CP-1001', 'NAO-EXISTE'] }]]), estoqueReal: async () => 1 });
        expect(r.get(101)).toMatchObject({ ok: false });
        expect(r.get(101).mensagem).toMatch(/NAO-EXISTE[\s\S]*foi aos demais códigos/);
        expect(estado().produtos['CP-1001'].quantity).toBe('1');
    });
    test('produto sem código na loja vai com o código do MaestriaTech (como o desktop)', async () => {
        regras.push([/produto_commerceplus_filial/, [{ produto: 101, id: '' }, { produto: 102, id: 'CP-1002' }]]);
        const m = await estoque.idsLigados(1, [101, 102]);
        expect(m.get(101).ids).toEqual(['101']);
        expect(m.get(102).ids).toEqual(['CP-1002']);
    });
});

const ctxPreco = (linha = {}) => ({ produto: { codigo: 101, indexado: false }, indice: 0, linhas: [{ TABELA: 1, PRECO: 50, PROMOCAO: 0, PROMOCIONAL_MARCADO: 'N', VALID_PROM: null, ...linha }] });

describe('Preço', () => {
    test('promoção marcada, menor que o preço e na validade; vencida, desmarcada ou maior vale o preço da tabela', () => {
        expect(precos.montar(ctxPreco({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-31' }), 1, { hoje: '2026-12-17' })).toMatchObject({ preco: 45, cheio: 50, promocao: true });
        expect(precos.montar(ctxPreco({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S' }), 1).preco).toBe(45);
        expect(precos.montar(ctxPreco({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-01' }), 1, { hoje: '2026-12-17' }).preco).toBe(50);
        expect(precos.montar(ctxPreco({ PROMOCAO: 45 }), 1).preco).toBe(50);
        expect(precos.montar(ctxPreco({ PROMOCAO: 55, PROMOCIONAL_MARCADO: 'S' }), 1).preco).toBe(50);
    });
    test('preço zerado ou sem linha na tabela é problema', () => {
        expect(precos.montar(ctxPreco({ PRECO: 0 }), 1).problema).toMatch(/zerado/);
        expect(precos.montar(ctxPreco(), 2).problema).toMatch(/tabela 2/);
    });
    test('envia o preço cheio e o promocional; sem tabela na integração = erro de configuração', async () => {
        const ligados = new Map([[101, { ids: ['CP-1001'] }]]);
        const contexto = async () => new Map([[101, ctxPreco({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S' })]]);
        const r = await precos.enviar(conf(), cliente(conf()), [101, 102], { ligados, contexto });
        expect(estado().produtos['CP-1001']).toEqual({ preco: 50, precopromo: 45 });
        expect(r.get(102)).toMatchObject({ ok: true, nada: true });
        await expect(precos.enviar(conf({ tabelaPrecoProduto: null }), cliente(conf()), [101], { ligados })).rejects.toMatchObject({ configuracao: true });
    });
});

describe('Cadastro do produto', () => {
    const dados = (extra = {}) => ({
        produto: { codigo: 101, descricao: 'Parafuso 1/2" "Aço"', descricao_ecommerce: 'Descrição\ncom quebra', peso: 0.5, num_original: 'OR-1', num_fabricante: '7890000000017', grade: 20 },
        marca: 'Marca "Fictícia"', grupo: 'Grupo', subgrupo: 'Sub', temCategoria: true, variacao: [{ descricao: 'Cor', valor: 'Azul' }, { descricao: 'Tamanho', valor: 'M' }],
        largura: 10, altura: 2, comprimento: 5, outroCodigo: 'OUTRO', custo: 12.345, garantia: 3, ncm: '73181500', ativoNaLoja: true, ...extra,
    });
    const opcoes = (ids, extra = {}) => ({
        ligados: new Map([[101, { ids }]]), ler: async () => dados(), contexto: async () => new Map([[101, ctxPreco()]]), saldo: async () => 7, fotos: async () => ({ urls: [], avisos: [] }), ...extra,
    });
    test('corpo: aspas preservadas, variação da grade, categorias, MPN escolhido e medida com vírgula', () => {
        const c = catalogo.corpo(conf(), dados(), { sku: 'A1', preco: { cheio: 50, preco: 45 }, estoque: 7, fotos: ['www.x/a.jpg'] });
        expect(c).toMatchObject({ sku: 'A1', nome: 'Parafuso 1/2" "Aço"', preco: 50, precopromo: 45, estoque: '7', mpn: 'OR-1', codigoagrupadorvariacao: 'grade_20',
            descricaovariacao: 'Cor=Azul;Tamanho=M', categorizacao: [{ categoria: 'Grupo>Sub' }, { categoria: 'Marca "Fictícia"' }], fotos: [{ url: 'www.x/a.jpg' }], liberado: 1 });
        expect(catalogo.corpo(conf({ mpn: 'IDENTIFICACAO_2' }), dados({ ativoNaLoja: false }), { sku: 'A1', preco: { cheio: 1, preco: 1 }, estoque: 0 })).toMatchObject({ mpn: 'OUTRO', liberado: 0 });
        expect(catalogo.medida('12,5 cm')).toBe(12.5);
    });
    test('SKU novo é cadastrado; foto com problema vira aviso e não trava', async () => {
        const r = await catalogo.enviarProduto(conf(), cliente(conf()), 101, opcoes(['CP-NOVO'], { fotos: async () => ({ urls: [], avisos: ['foto 1 ilegível'] }) }));
        expect(r).toMatchObject({ ok: true, avisos: ['foto 1 ilegível'] });
        expect(estado().produtos['CP-NOVO']).toMatchObject({ nome: 'Parafuso 1/2" "Aço"', estoque: '7' });
    });
    test('SKU que já existe: atualiza preço e estoque e avisa que o cadastro não mudou', async () => {
        const r = await catalogo.enviarProduto(conf(), cliente(conf()), 101, opcoes(['CP-1001']));
        expect(r.ok).toBe(true);
        expect(r.mensagem).toMatch(/já existe na loja: preço e estoque atualizados, o cadastro não mudou/);
        expect(estado().produtos['CP-1001']).toEqual({ preco: 50, precopromo: 50, quantity: '7' });
    });
});

describe('Fotos e FTP', () => {
    const { execFileSync } = require('child_process');
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    let f;
    afterEach(async () => { if (f) await f.fechar(); f = null; });
    const abrir = async (opcoes) => { f = simulador.criarFtp(opcoes); return `127.0.0.1:${await f.ouvir(0)}`; };
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

    test('endereço do servidor e das imagens, nomes sem acento e sem repetir', () => {
        expect(ftp.endereco('loja.exemplo.com.br')).toMatchObject({ host: 'ftp.loja.exemplo.com.br', port: 21, local: false });
        expect(ftp.endereco('ftp://ftp.loja.exemplo.com.br:2121/x')).toMatchObject({ host: 'ftp.loja.exemplo.com.br', port: 2121 });
        expect(fotos.enderecoImagens({ ftpServidor: 'ftp.loja.exemplo.com.br', ftpUrlImagens: 'imagens/' })).toBe('www.loja.exemplo.com.br/imagens');
        expect(fotos.enderecoImagens({ ftpServidor: 'x', ftpUrlImagens: 'https://cdn.exemplo.com.br/f/' })).toBe('https://cdn.exemplo.com.br/f');
        expect(fotos.nomesArquivos('A1', [{ seq: 1, descricao: 'Visão lateral' }, { seq: 2, descricao: 'visao lateral' }, { seq: 3, descricao: '' }])).toEqual(['A1-Visao--lateral.jpg', 'A1-visao--lateral-2.jpg', 'A1-3.jpg']);
    });
    test('só saem do FTP os arquivos antigos do próprio SKU (o desktop apagava os de outros produtos)', () => {
        const existentes = ['10-1.jpg', '10-2.jpg', '10-A-1.jpg', '110-1.jpg', 'x10-1.jpg', '10-leia.txt'];
        expect(fotos.antigos('10', existentes, ['10-1.jpg'], ['10-A'])).toEqual(['10-2.jpg']);
    });
    test('envia, lista e apaga; senha errada não aparece no erro', async () => {
        const servidor = await abrir();
        const c = await ftp.conectar(servidor, { usuario: simulador.FTP_USUARIO, senha: simulador.FTP_SENHA });
        await c.enviar('A1-1.jpg', jpg);
        expect(await c.listar()).toEqual(['A1-1.jpg']);
        expect(f.arquivos.get('A1-1.jpg').equals(jpg)).toBe(true);
        await c.apagar('A1-1.jpg');
        await c.apagar('nao-existe.jpg');
        expect(f.arquivos.size).toBe(0);
        await expect(c.enviar('a\r\nDELE b', jpg)).rejects.toThrow(/caractere inválido/);
        await c.sair();
        const erro = await ftp.conectar(servidor, { usuario: simulador.FTP_USUARIO, senha: 'senha-errada' }).catch((e) => e);
        expect(erro.message).toMatch(/usuário ou a senha/);
        expect(erro.message).not.toMatch(/senha-errada/);
    });
    test('FTP com TLS: certificado que não é de confiança é recusado; de confiança envia e lista', async () => {
        const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cplus-'));
        try {
            try {
                execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=ftp.ficticio.test', '-keyout', path.join(pasta, 'k.pem'), '-out', path.join(pasta, 'c.pem')], { stdio: 'ignore' });
            } catch (e) { console.warn('openssl não disponível: teste do FTP com TLS não executado'); return; }
            const key = fs.readFileSync(path.join(pasta, 'k.pem'));
            const cert = fs.readFileSync(path.join(pasta, 'c.pem'));
            const servidor = await abrir({ tls: { key, cert } });
            const acesso = { usuario: simulador.FTP_USUARIO, senha: simulador.FTP_SENHA, seguro: true };
            await expect(ftp.conectar(servidor, acesso)).rejects.toThrow(/conexão segura/);
            const c = await ftp.conectar(servidor, { ...acesso, tls: { ca: cert } });
            await c.enviar('A1-1.jpg', jpg);
            expect(await c.listar()).toEqual(['A1-1.jpg']);
            expect(f.arquivos.get('A1-1.jpg').equals(jpg)).toBe(true);
            await c.sair();
        } finally { fs.rmSync(pasta, { recursive: true, force: true }); }
    });
    test('sem FTP e sem endereço público: aviso; com endereço público: rota de leitura da API', async () => {
        const lista = [{ codigo: 9, seq: 1, descricao: '' }];
        expect((await fotos.preparar(conf(), 101, 'A1', { fotos: lista, base: '' })).avisos[0]).toMatch(/API_URL_PUBLICA/);
        expect(await fotos.preparar(conf(), 101, 'A1', { fotos: lista, base: 'https://api.exemplo.com.br' })).toEqual({ urls: ['https://api.exemplo.com.br/produto/foto/arquivo/9'], avisos: [] });
    });
    test('FTP externo sem liberação no servidor não é chamado', async () => {
        await expect(fotos.testarFtp({ ftpServidor: 'ftp.loja.exemplo.com.br' }, {})).rejects.toThrow(/desligado/);
    });
});

describe('Fila', () => {
    const linha = (extra = {}) => ({ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 900, empresa: 1, data_cadastro: '2026-12-17 10:00:00', resultado: '', conteudo: '', ...extra });
    const tentou = (tentativas, extra = {}) => linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas, ...extra }) });
    test('situação: aguardando, com erro, esgotada (5 tentativas ou definitivo), não enviado; renovada zera as tentativas', () => {
        expect(fila.situacao(linha())).toBe('aguardando');
        expect(fila.situacao(tentou(2))).toBe('com_erro');
        expect(fila.situacao(tentou(5))).toBe('esgotada');
        expect(fila.situacao(tentou(1, { definitivo: true }))).toBe('esgotada');
        expect(fila.situacao({ ...tentou(5), data_cadastro: '2026-12-18 10:00:00' })).toBe('com_erro');
        expect(fila.situacao(linha({ objeto: 'GRADE' }))).toBe('nao_enviado');
        expect(fila.podeTentar(tentou(5))).toBe(false);
        expect(fila.podeTentar(tentou(5), { manual: true })).toBe(true);
    });
    test('envio desligado: nada a enviar; objeto que a integração não envia: definitivo', async () => {
        const desligada = conf({ integrarEstoque: false, integrarProduto: false });
        for (const objeto of ['ESTOQUE_PRODUTO', 'PRODUTO']) {
            const r = await fila.enviarGrupo(desligada, cliente(desligada), objeto, [linha({ objeto }), linha({ id: 2, objeto })]);
            expect(r.every((x) => x.r.ok && x.r.nada)).toBe(true);
        }
        const p = await fila.enviarGrupo(conf(), cliente(conf()), 'GRADE', [linha({ objeto: 'GRADE' })]);
        expect(p[0].r).toMatchObject({ ok: false, definitivo: true });
        expect(chamadas()).toHaveLength(0);
    });
    test('pôr na fila: prioridades do desktop (5, 8 e 7); estoque com o código do produto no setor', async () => {
        regras.push([/prod_setor ps/, [{ produto: 101, id: 900 }]]);
        expect(await fila.enfileirarProdutos(conf(), [101, 101, 102], { cadastro: true })).toEqual({ produto: 2, estoque: 1, preco: 2 });
        const sqls = executadas.filter((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql)).map((e) => e.sql);
        expect(sqls[0]).toMatch(/\(101, 'PRODUTO', 'COMMERCEPLUS', NOW\(\), 1, 5, '', 0, ''\)/);
        expect(sqls[1]).toMatch(/\(900, 'ESTOQUE_PRODUTO', 'COMMERCEPLUS', NOW\(\), 1, 8, '', 0, ''\)/);
        expect(sqls[2]).toMatch(/\(102, 'PRECO_PRODUTO', 'COMMERCEPLUS', NOW\(\), 1, 7, '', 0, ''\)/);
        expect(await fila.enfileirarProdutos(conf({ tabelaPrecoProduto: null }), [101])).toEqual({ produto: 0, estoque: 1, preco: 0 });
    });
});

describe('Gancho do serviço de preços', () => {
    const tabelas = [/information_schema\.TABLES/, (r) => (String(r.banco).endsWith('publico') ? [{ t: 'produto_commerceplus_filial' }] : [{ t: 'integracao_commerceplus' }])];
    test('preço da tabela da integração gera PRECO_PRODUTO (prioridade 7) só do produto marcado; custo não vai à loja', async () => {
        regras.push(tabelas, [/INSERT INTO teste_principal\.pendencias_integracao/, [{ affectedRows: 1 }]]);
        const tx = { sequelize: require('../../databases/sq_principal') };
        await extensoes.aoGravarPreco({ produto: 101, tabelas: [1], origem: 'RA', transaction: tx });
        const ins = executadas.find((e) => /'COMMERCEPLUS'/.test(e.sql));
        expect(ins.sql).toMatch(/'PRECO_PRODUTO', 'COMMERCEPLUS', NOW\(\), i\.EMPRESA_ID, 7/);
        expect(ins.sql).toMatch(/i\.TABELA_PRECO_PRODUTO_ID IN \(:tabelas\)/);
        expect(ins.sql).toMatch(/INTEGRAR_COMMERCEPLUS = 'S'/);
        expect(ins.transaction).toBe(tx);
        executadas.length = 0;
        await extensoes.aoGravarCusto({ produto: 101, custo: 10, transaction: tx });
        expect(executadas.find((e) => /'COMMERCEPLUS'/.test(e.sql))).toBeUndefined();
    });
});

describe('Vínculos', () => {
    test('validação: empresa liberada, S/N, ativo na loja, códigos sem repetição', () => {
        const { empresas, erros } = vinculos.validar({ empresas: [{ empresa_id: 1, integrar: 's', codigos: [' 501 ', '502'] }] }, [1]);
        expect(erros).toEqual([]);
        expect(empresas).toEqual([{ empresa: 1, integrar: 'S', ativo: 'N', codigos: ['501', '502'] }]);
        const r = vinculos.validar({ empresas: [{ empresa_id: 2, integrar: 'S' }, { empresa_id: 1, integrar: 'X', ativo: 'Z', codigos: ['ab', 'AB', '', 'a b', 'x'.repeat(21)] }] }, [1]).erros.join('|');
        [/Empresa 2: sem a integração/, /informe se integra/, /ativo na loja/, /AB está repetido/, /código da loja vazio/, /caracteres inválidos/, /passa de 20/].forEach((p) => expect(r).toMatch(p));
        expect(vinculos.validar({}, [1]).erros).toHaveLength(1);
    });
    test('grade: "aplicar aos produtos" marca os produtos da grade em cada empresa, na transação', async () => {
        regras.push([/SELECT CODIGO AS c FROM teste_publico\.cad_prod WHERE GRADE = :g/, [{ c: 201 }, { c: 202 }]]);
        expect(await vinculos.marcarProdutosDaGrade(20, [{ empresa: 1, integrar: 'S', ativo: 'S' }], 'TX')).toBe(2);
        const upd = executadas.find((e) => /UPDATE teste_publico\.produto_commerceplus_filial/.test(e.sql));
        expect(upd.repl).toMatchObject({ integrar: 'S', ativo: 'S', produtos: [201, 202], empresa: 1 });
        expect(upd.transaction).toBe('TX');
        expect(executadas.some((e) => /INSERT INTO teste_publico\.produto_commerceplus_filial/.test(e.sql) && /NOT EXISTS/.test(e.sql))).toBe(true);
    });
});

describe('Ligações dos pedidos', () => {
    test('validação: canal e tipo de frete sem repetir; cada transportadora guarda um tipo de frete só', () => {
        const r = ligacoes.validar({ canais: [{ canal: 'Loja A', fornecedor: 5 }, { canal: 'loja a', fornecedor: 6 }, { canal: 'B' }], envios: [{ forma_envio: 'PAC', fornecedor: 7 }, { forma_envio: 'SEDEX', fornecedor: 7 }] });
        const t = r.problemas.join('|');
        [/Canal "loja a" repetido/, /escolha o fornecedor intermediador/, /Transportadora 7 em dois tipos de frete/].forEach((p) => expect(t).toMatch(p));
        expect(ligacoes.validar({}).problemas).toHaveLength(1);
        expect(ligacoes.validar({ envios: [] })).toEqual({ canais: null, envios: [], problemas: [] });
    });
    test('ligar pelo pedido: transportadora que já guarda outro tipo de frete é recusada (409) sem gravar', async () => {
        const falta = jest.spyOn(pedidos, 'ligacoesFaltando').mockResolvedValue({ transportadora: { codigo: 'Entrega Expressa' }, intermediador: null });
        try {
            regras.push([/SELECT CODIGO AS c FROM teste_publico\.cad_forn/, [{ c: 7 }]], [/AS atual FROM teste_publico\.cad_forn/, [{ atual: 'Entrega Econômica' }]]);
            const resumo = { envio: { codigo: 'Entrega Expressa' } };
            await expect(ligacoes.ligar({ userId: 7 }, resumo, 'transportadora', 7)).rejects.toMatchObject({ status: 409 });
            await expect(ligacoes.ligar({ userId: 7 }, resumo, 'intermediador', 7)).rejects.toMatchObject({ status: 409 });
            await expect(ligacoes.ligar({ userId: 7 }, resumo, 'transportadora', 8)).rejects.toMatchObject({ status: 422 });
            expect(executadas.some((e) => /^\s*(UPDATE|INSERT)/.test(e.sql))).toBe(false);
            regras[1][1] = [{ atual: '' }];
            expect(await ligacoes.ligar({ userId: 7 }, resumo, 'transportadora', 7)).toBe('Entrega Expressa');
            expect(executadas.find((e) => /UPDATE teste_publico\.cad_forn/.test(e.sql)).repl).toMatchObject({ codigo: 'Entrega Expressa', c: 7 });
            expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_forn', registroId: 7 }));
        } finally { falta.mockRestore(); }
    });
});

describe('Pedidos', () => {
    const I = simulador.INSTITUICOES;
    test('situação: aprovado → AI, aguardando pagamento → EA, cancelado e outros não entram', () => {
        const s = (status) => conversao.situacaoSax(conversao.situacaoDaLoja({ status }));
        expect([s('Aprovado'), s('aguardando'), s('aguardando pagto'), s('cancelado'), s('em análise')]).toEqual(['AI', 'EA', 'EA', null, null]);
    });
    test('números, datas e documentos da loja', () => {
        expect([conversao.n('10.50'), conversao.n('1.234,56'), conversao.n(3), conversao.n(null)]).toEqual([10.5, 1234.56, 3, 0]);
        expect(conversao.dataLoja('05/12/2026 14:03:09')).toBe('2026-12-05 14:03:09');
        expect(conversao.dataLoja('00/00/0000')).toBeNull();
        expect(conversao.documentoDoPedido({ cliente: { cpf: '111.111.111-11' } })).toEqual({ documento: '', invalido: '11111111111' });
        expect(conversao.instituicao({ cnpjinstituicaopagamento: '00.000.000/0000-00' })).toBe('');
    });
    test('pagamento: de-para da instituição com as parcelas da loja e a soma sempre igual ao total (o desktop errava)', () => {
        const regrasPg = { depara: { [I.cartao]: { tipo_recebimento_id: 5, forma_pagamento_id: 0 } }, tipoPadrao: 9, tipoCartao: 8, tipos: { 5: { cartao: true, dias_compensacao: 30 } }, formas: {} };
        const p = simulador.montarPedido(9001, { parcelas: 3, desconto: 8, taxas: 1.5, valorFrete: 19.9 });
        const r = pagamento.calcular(p, regrasPg, { hoje: '2026-12-19', pago: true });
        expect(r).toMatchObject({ tipo_recebimento_id: 5, sem_depara: false, quantidade: 3, desconto: 8, frete: 19.9, outras_despesas: 1.5, acrescimo: 0, pendencias: [], total: 113.4 });
        expect(r.parcelas.reduce((s, x) => s + x.valor, 0)).toBeCloseTo(113.4, 2);
        const sete = pagamento.calcular(simulador.montarPedido(9001, { parcelas: 7, valorFrete: 0 }), regrasPg, { hoje: '2026-12-19' });
        expect(sete.parcelas).toHaveLength(7);
        expect(Math.round(sete.parcelas.reduce((s, x) => s + x.valor, 0) * 100)).toBe(10000);
    });
    test('instituição sem de-para: tipo de cartão da integração com aviso; sem instituição, tipo padrão sem aviso; sem tipo nenhum, pendência', () => {
        const regrasPg = { depara: {}, tipoPadrao: 9, tipoCartao: 8 };
        const sem = pagamento.calcular(simulador.montarPedido(9002, { instituicao: I.boleto }), regrasPg);
        expect(sem.tipo_recebimento_id).toBe(8);
        expect(sem.pendencias[0]).toMatch(/Instituição de pagamento sem tipo/);
        expect(pagamento.calcular(simulador.montarPedido(9002, { instituicao: '' }), regrasPg)).toMatchObject({ tipo_recebimento_id: 9, pendencias: [] });
        expect(pagamento.calcular(simulador.montarPedido(9002), { depara: {} })).toMatchObject({ tipo_recebimento_id: null, pendencias: [pagamento.PENDENCIA_SEM_TIPO] });
    });
    test('total da loja diferente da conta: a diferença vira acréscimo ou desconto', () => {
        expect(pagamento.totais({ ...simulador.montarPedido(9001), precototal: '125' })).toMatchObject({ total: 125, acrescimo: 5, desconto: 0 });
        expect(pagamento.totais({ ...simulador.montarPedido(9001), precototal: '115' })).toMatchObject({ total: 115, acrescimo: 0, desconto: 5 });
    });
    test('leitura da loja: todas as páginas das três consultas, sem repetir; orçamentos desligados não são lidos', async () => {
        const resumo = { mensagens: [] };
        const lidos = await pedidos.lerDaLoja(conf(), cliente(conf()), resumo);
        expect(lidos.map((p) => p.idpedido).sort()).toEqual(['9001', '9002', '9003', '9004', '9005']);
        expect(resumo.mensagens).toEqual([]);
        const so = await pedidos.lerDaLoja(conf({ sincronizarOrcamentos: false }), cliente(conf()), resumo);
        expect(so.map((p) => p.idpedido)).not.toContain('9002');
    });
    test('conversão: cliente, telefones, canal e observação sem a frase fixa do desktop', () => {
        const p = simulador.montarPedido(9001, { canal: simulador.CANAIS.marketplace });
        const d = conversao.documentoDoPedido(p);
        expect(d.documento).toHaveLength(11);
        expect(conversao.telefone('00000000000')).toBe('');
        expect(conversao.dadosCliente(p, d.documento)).toMatchObject({ tipo: 'F', telefone: '(44)3000-0000', celular: '(44)99900-0000' });
        expect(conversao.canal(p)).toMatchObject({ nome: 'Marketplace Fictício', cnpj: simulador.CANAIS.marketplace.cnpjintermediador });
        expect(conversao.observacao(p)).toBe('Pedido 9001 da Commerceplus - canal: Marketplace Fictício - envio: Entrega Econômica');
    });
});

describe('Nota, XML e rastreio', () => {
    const chave = '4'.repeat(44);
    const preparar = ({ nota = {}, ped = {}, rastreio = null } = {}) => regras.push(
        [/FROM teste_principal\.cad_nf n/, [{ codigo: 70, pedido: 500, numero: 123, serie: '1', chave, situacao_nfe: 'A', cancelada: 'N', ...nota }]],
        [/FROM teste_principal\.cad_orca o/, [{ codigo: 500, marcado: 'S', registro: 3, numero: '9001', status_loja: 'aprovado', nota_avisada: 0, xml_avisado: 0, situacao_enviada: '', ...ped }]],
        [/FROM teste_principal\.xml_fatur/, [{ xml: '<nfeProc/>' }]],
        [/FROM teste_principal\.codigo_rastreamento WHERE/, rastreio ? [{ codigo: 40, nf: 70, orcamento: 500, entregue: 'N', cod: 'BR1', ...rastreio }] : []],
    );
    const loja = () => estado().pedidos.find((p) => p.idpedido === '9001');
    test('nota autorizada vai com número, série e chave; XML só entra na fila com a opção ligada', async () => {
        preparar();
        expect(await retorno.processarNota(conf(), cliente(conf()), 70)).toMatchObject({ ok: true });
        expect(loja()).toMatchObject({ situacao: 'preparando', chavenfe: chave, numnfe: '123', serienfe: '1' });
        expect(executadas.some((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql))).toBe(false);
        await retorno.processarNota(conf({ enviarXml: true }), cliente(conf()), 70);
        expect(executadas.find((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql)).repl.objeto).toBe('XML_NOTA_FISCAL');
    });
    test('nota não autorizada espera; cancelada ou de pedido cancelado na loja não vai', async () => {
        preparar({ nota: { situacao_nfe: 'N' } });
        expect(await retorno.processarNota(conf(), cliente(conf()), 70)).toMatchObject({ aguardar: true });
        regras.length = 0; preparar({ nota: { cancelada: 'S' } });
        expect(await retorno.processarNota(conf(), cliente(conf()), 70)).toMatchObject({ nada: true });
        regras.length = 0; preparar({ ped: { status_loja: 'cancelado' } });
        expect(await retorno.processarNota(conf(), cliente(conf()), 70)).toMatchObject({ nada: true });
        expect(chamadas()).toHaveLength(0);
    });
    test('XML: desligado não envia; ligado envia depois da nota', async () => {
        preparar({ ped: { nota_avisada: 70 } });
        expect(await retorno.processarXml(conf(), cliente(conf()), 70)).toMatchObject({ nada: true });
        expect(await retorno.processarXml(conf({ enviarXml: true }), cliente(conf()), 70)).toMatchObject({ ok: true });
        expect(loja().xmlnfe).toBe('<nfeProc/>');
    });
    test('rastreio espera a nota; depois vai como enviado e, com a entrega, como entregue', async () => {
        preparar({ rastreio: {} });
        expect(await retorno.processarRastreio(conf(), cliente(conf()), 40)).toMatchObject({ aguardar: true });
        regras.length = 0; preparar({ ped: { nota_avisada: 70 }, rastreio: {} });
        expect(await retorno.processarRastreio(conf(), cliente(conf()), 40)).toMatchObject({ ok: true });
        expect(loja()).toMatchObject({ situacao: 'enviado', codigorastreamento: 'BR1' });
        regras.length = 0; preparar({ ped: { nota_avisada: 70, situacao_enviada: 'enviado', rastreio_id: 40, rastreio: 'BR1' }, rastreio: { entregue: 'S' } });
        expect(await retorno.processarRastreio(conf(), cliente(conf()), 40)).toMatchObject({ ok: true });
        expect(loja().situacao).toBe('entregue');
    });
});

describe('Rotas', () => {
    const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

    test('403 sem as permissões (consultar 1014.01/315.01, enviar 433.53, excluir 433.55, vincular 1014.03/315.03/433.53)', async () => {
        negar('1014.01', '315.01', '433.53', '433.55', '1014.03', '315.03');
        expect((await pedir(ctl.listar, { params: { id: '1' } })).status).toBe(403);
        expect((await pedir(ctl.reenviar, { params: { id: '1' }, body: { ids: [1] } })).status).toBe(403);
        expect((await pedir(ctl.enviar, { params: { id: '1' } })).status).toBe(403);
        expect((await pedir(ctl.conferir, { params: { id: '1' } })).status).toBe(403);
        const ex = await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1] } });
        expect(ex.status).toBe(403);
        expect(ex.corpo.message).toMatch(/433\.55/);
        expect((await pedir(ctl.vinculos, { params: { tipo: 'produto', id: '101' } })).status).toBe(403);
        expect((await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: {} })).status).toBe(403);
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'produto', id: '101' } })).status).toBe(403);
        expect(executadas.filter((e) => /DELETE|INSERT|UPDATE/.test(e.sql))).toHaveLength(0);
    });

    test('empresa não liberada: 404; reenviar sem ids: 422; pendência que sumiu: 404 sem excluir', async () => {
        expect((await pedir(ctl.listar, { params: { id: '2' } })).status).toBe(404);
        expect((await pedir(ctl.reenviar, { params: { id: '1' }, body: {} })).status).toBe(422);
        expect((await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1, 2] } })).status).toBe(404);
        expect(executadas.filter((e) => /DELETE/.test(e.sql))).toHaveLength(0);
    });

    test('excluir: tudo ou nada e auditoria de cada uma', async () => {
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'COMMERCEPLUS' AND EMPRESA_ID = :empresa AND ID IN/,
            [{ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 101, empresa: 1, data_cadastro: '2026-12-17 10:00:00', resultado: 'erro', conteudo: '' }]]);
        const r = await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1] } });
        expect(r.status).toBe(200);
        expect(executadas.some((e) => /DELETE FROM teste_principal\.pendencias_integracao WHERE API = 'COMMERCEPLUS'/.test(e.sql))).toBe(true);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pendencias_integracao', acao: 'E', registroId: 1 }));
    });

    test('vínculos: tipo inválido 404; código de outro produto na mesma empresa 422 sem gravar; gravação com auditoria no produto', async () => {
        expect((await pedir(ctl.vinculos, { params: { tipo: 'marca', id: '1' } })).status).toBe(404);
        regras.push([/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, [{ codigo: 101, descricao: 'Camiseta', ativo: 'S', grade: 0 }]],
            [/FROM teste_principal\.integracao_commerceplus i LEFT JOIN/, [{ empresa: 1, ativo: 1, web: 1, nome: 'Loja' }, { empresa: 2, ativo: 1, web: 1, nome: 'Outra' }]],
            [/FROM teste_publico\.produto_commerceplus_ids i LEFT JOIN/, [{ registro: 102, codigo: '502', descricao: 'Calça' }]]);
        const r = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 1, integrar: 'S', codigos: ['501', '502'] }] } });
        expect(r.status).toBe(422);
        expect(r.corpo.usados).toEqual([{ empresa: 1, codigo: '502', registro: 102, descricao: 'Calça' }]);
        expect(executadas.filter((e) => /DELETE|INSERT|UPDATE/.test(e.sql))).toHaveLength(0);
        const outra = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 2, integrar: 'S', codigos: ['501'] }] } });
        expect(outra.status).toBe(422);
        regras.splice(2, 1);
        const ok = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: ['501'] }] } });
        expect(ok.status).toBe(200);
        expect(executadas.some((e) => /INSERT INTO teste_publico\.produto_commerceplus_ids/.test(e.sql) && e.transaction === 'TX')).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_publico\.produto_commerceplus_ids WHERE PRODUTO_ID = :id AND EMPRESA_ID = :empresa/.test(e.sql) && e.repl.empresa === 1)).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_publico\.produto_commerceplus_ids/.test(e.sql) && e.repl.empresa === 2)).toBe(false);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_prod', registroId: 101, acao: 'A' }));
    });

    test('enviar agora: tipo inválido 404; sem empresa marcada 409', async () => {
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'padronizado', id: '5' } })).status).toBe(404);
        regras.push([/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, [{ codigo: 101, descricao: 'Camiseta', ativo: 'S', grade: 0 }]],
            [/FROM teste_principal\.integracao_commerceplus i LEFT JOIN/, [{ empresa: 1, ativo: 1, web: 1, nome: 'Loja' }]]);
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'produto', id: '101' } })).status).toBe(409);
    });
});
