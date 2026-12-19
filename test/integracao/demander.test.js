/*
 * Testes da integração Demander (services/integracao/demander): leitor do arquivo (registros 16, 17 e 18), cliente HTTP
 * contra o simulador (demo/demander_simulado.js: as duas chamadas, token errado, limite de 2 chamadas a cada 5 minutos
 * e 429) e as regras puras da importação (situação pelo status, itens com desconto, parcelas, observações, telefone).
 * Nunca chama a Demander real. Rodar: npx jest test/integracao/demander
 */
jest.mock('../../services/integracao/demander/log', () => ({ registrar: jest.fn() }));

const arquivo = require('../../services/integracao/demander/arquivo');
const http = require('../../services/integracao/demander/cliente_http');
const configuracao = require('../../services/integracao/demander/configuracao');
const pedidos = require('../../services/integracao/demander/pedidos');
const simulador = require('../../demo/demander_simulado');

const CLIENTE = {
    codigo: 5501, documento: '11.222.333/0001-81', razao: 'Comercial Fictícia Ltda', fantasia: 'Loja Fictícia', endereco: 'Rua das Flores',
    numero: 120, bairro: 'Centro', cep: '89000-000', uf: 'SC', cidade: 4202404, telefone: '(00)0000-0000', celular: '(47) 99999-1234', email: 'compras@exemplo.invalid',
};
const PEDIDO = {
    numero: 70001, identificador: 990001, status: 1, forma_pagamento: 3, condicao_pagamento: 2, vendedor: 4, tipo_pedido: 2,
    emissao: '2026-12-18 10:15:00', frete: 12.5, observacao_interna: 'Entregar pela manhã', observacao_cliente: 'Cliente pediu nota com pedido',
    cliente: CLIENTE,
    itens: [
        { produto: 10, quantidade: 2, unitario_sem_desconto: 50, unitario_com_desconto: 45, unitario_lista: 52 },
        { produto: 11, quantidade: 1, unitario: 30, observacao: 'Cor azul' },
    ],
};

describe('arquivo', () => {
    test('cabeçalho, pedido com itens e cliente ligado ao pedido', () => {
        const texto = ['EXPORTACAO DEMANDER|123|2026-12-18 10:20:00|18/12/2026 10:21:00', ...simulador.linhasDoPedido(PEDIDO)].join('\r\n');
        const r = arquivo.ler(texto);
        expect(r.cabecalho).toMatchObject({ id: '123', data_requisicao: '2026-12-18 10:20:00', data_arquivo: '2026-12-18 10:21:00' });
        expect(r.pedidos).toHaveLength(1);
        const p = r.pedidos[0];
        expect(p).toMatchObject({ numero: 70001, identificador: 990001, status: 1, vendedor: 4, condicao_pagamento: '2', forma_pagamento: '3', cancelado: false, valor_frete: 12.5 });
        expect(p.itens).toHaveLength(2);
        expect(p.itens[0]).toMatchObject({ produto: '10', quantidade: 2, unitario_sem_desconto: 50, unitario_com_desconto: 45, unitario_lista: 52 });
        expect(p.cliente).toMatchObject({ codigo_demander: 5501, razao_social: 'Comercial Fictícia Ltda', uf: 'SC', numero: '120' });
        expect(p.linhas).toHaveLength(4); // 16, dois 17 e o 18
        expect(arquivo.assinatura(p.linhas)).toBe(arquivo.assinatura(p.linhas.join('\n')));
    });
    test('linhas guardadas relidas sem cabeçalho e item antes do pedido', () => {
        const linhas = simulador.linhasDoPedido(PEDIDO);
        expect(arquivo.ler(linhas.join('\n'), { semCabecalho: true }).pedidos[0].numero).toBe(70001);
        expect(arquivo.ler(linhas.join('\n')).cabecalho).toBeNull(); // 1ª linha é um 16: não é cabeçalho
        expect(() => arquivo.ler(['HEADER VIA API|1|0|0', linhas[1]].join('\n'))).toThrow(/item/);
        expect(arquivo.ler('HEADER VIA API|1|0|0').cabecalho.data_arquivo).toBeNull();
        expect(arquivo.ler('').pedidos).toEqual([]);
    });
    test('datas, decimais e Latin-1', () => {
        expect(arquivo.dataHora('2026-01-02')).toBe('2026-01-02 00:00:00');
        expect(arquivo.dataHora('02/01/2026 3:04:05')).toBe('2026-01-02 03:04:05');
        expect(arquivo.dataHora('1899-12-30 00:00:00')).toBeNull();
        expect(arquivo.decimal('1234.5')).toBe(1234.5);
        expect(arquivo.decimal('12,5')).toBe(12.5);
        expect(arquivo.decodificar(Buffer.from('Ação', 'latin1'))).toBe('Ação');
        expect(arquivo.decodificar(Buffer.from('Ação', 'utf8'))).toBe('Ação');
    });
});

describe('cliente HTTP contra o simulador', () => {
    let sim;
    let porta;
    beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
    afterAll(() => sim.fechar());
    beforeEach(() => { sim.reiniciar(); http.limparJanelas(); });
    const conf = (extra = {}) => ({ empresaId: 1, url: `http://127.0.0.1:${porta}/exportacao_dados.php`, token: simulador.TOKEN, ...extra });

    test('as duas chamadas trazem o arquivo com o pedido', async () => {
        sim.novoPedido({ ...PEDIDO });
        const texto = await http.criarCliente(conf()).lerArquivo('2026-12-01 00:00:00');
        const r = arquivo.ler(texto);
        expect(r.pedidos.map((p) => p.numero)).toEqual([70001]);
        expect(r.cabecalho.data_arquivo).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });
    test('token errado, sem configuração e chamada fora da máquina', async () => {
        await expect(http.criarCliente(conf({ token: 'outro' })).lerArquivo('2026-12-01 00:00:00')).rejects.toMatchObject({ status: 401 });
        await expect(http.criarCliente(conf({ token: '' })).lerArquivo('2026-12-01 00:00:00')).rejects.toMatchObject({ configuracao: true });
        await expect(http.criarCliente(conf({ url: 'https://busca-erp.demander.com.br/x.php' }), { env: {} }).lerArquivo('2026-12-01 00:00:00'))
            .rejects.toMatchObject({ desligado: true });
    });
    test('limite: a 2ª leitura na mesma janela não chama; 429 da Demander vira limite', async () => {
        const cliente = http.criarCliente(conf());
        await cliente.lerArquivo('2026-12-01 00:00:00');
        const antes = sim.estado.chamadas.length;
        await expect(cliente.lerArquivo('2026-12-01 00:00:00')).rejects.toMatchObject({ limite: true });
        expect(sim.estado.chamadas.length).toBe(antes);
        http.limparJanelas();
        sim.estado.config.limite = true;
        await expect(http.criarCliente(conf(), { semJanela: true }).lerArquivo('2026-12-01 00:00:00')).rejects.toMatchObject({ limite: true, status: 429 });
        expect(http.mensagemLimite(90)).toMatch(/2 min/);
    });
});

describe('configuração', () => {
    test('token cifrado volta igual e nunca aparece para a tela', () => {
        const env = { DEMANDER_CHAVE_CRIPTOGRAFIA: 'a'.repeat(64) };
        const cifrado = configuracao.cifrarToken(3, 'segredo-123', env);
        expect(cifrado).not.toContain('segredo');
        expect(configuracao.decifrarToken(3, cifrado, env)).toBe('segredo-123');
        expect(() => configuracao.decifrarToken(4, cifrado, env)).toThrow(/token/);
        const conf = configuracao.montar({ ID: 1, EMPRESA_ID: 3, ATIVO: 'S', CREDENCIAIS_WEB: cifrado, TOKEN: 'antigo', URL: 'http://x', STATUS_PEDIDO_DEMANDER_ID: 0 }, env);
        expect(conf).toMatchObject({ token: 'segredo-123', tokenDoDesktop: false, statusPedidoDemander: 0, importarPedidos: true });
        expect(JSON.stringify(configuracao.paraTela(conf))).not.toContain('segredo');
        expect(configuracao.montar({ EMPRESA_ID: 3, TOKEN: 'do-desktop' }, env)).toMatchObject({ token: 'do-desktop', tokenDoDesktop: true });
    });
});

describe('regras da importação', () => {
    const conf = {
        statusOrcamentoDemander: 1, statusPedidoDemander: 2, importarOrcamentos: true, importarPedidos: false,
        observacaoInterna: 'OBSERVACAO_2', observacaoCliente: 'OBSERVACAO_1', observacaoIntegracao: 'NAO_IMPORTAR',
    };
    test('situação pelo status do pedido (e não pelo tipo de pedido, como o desktop)', () => {
        expect(pedidos.situacaoNova(conf, { status: 1, tipo_pedido: 2 }).situacao).toBe('EA');
        expect(pedidos.situacaoNova(conf, { status: 2, tipo_pedido: 1 })).toMatchObject({ situacao: null, motivo: expect.stringMatching(/Importar pedidos/) });
        expect(pedidos.situacaoNova({ ...conf, importarPedidos: true }, { status: 2 }).situacao).toBe('AI');
        expect(pedidos.situacaoNova(conf, { status: 9 }).motivo).toMatch(/Status 9/);
    });
    test('itens: com desconto, o unitário é o sem desconto e o desconto é a diferença', () => {
        const p = arquivo.ler(simulador.linhasDoPedido(PEDIDO).join('\n'), { semCabecalho: true }).pedidos[0];
        const itens = pedidos.itensDoPedido(p, 7);
        expect(itens[0]).toMatchObject({ produto: 10, unitario: 50, desconto: 10, bruto: 100, tabela: 7, preco: { preco_tabela: 52 } });
        expect(itens[1]).toMatchObject({ produto: 11, unitario: 30, desconto: 0, preco: { preco_tabela: 30 }, posterior: { COMPLEMENTO: 'Cor azul' } });
    });
    test('parcelas a partir da data do pedido, a 1ª com a diferença', () => {
        const ps = pedidos.parcelasDaForma({ parcelas: 3, diasEntrada: 30, intervalo: 30 }, 100, '2026-12-18', 5);
        expect(ps.map((x) => x.valor)).toEqual([33.34, 33.33, 33.33]);
        expect(ps.map((x) => x.vencimento)).toEqual(['2027-01-17', '2027-02-16', '2027-03-18']);
        expect(pedidos.parcelasDaForma({ parcelas: 0 }, 50, '2026-12-18', 5)).toEqual([{ parcela: 1, valor: 50, vencimento: '2026-12-18', tipo_receb: 5 }]);
    });
    test('observações nos campos escolhidos', () => {
        expect(pedidos.observacoes(conf, { observacao_interna: 'A', observacao_cliente: 'B', observacao_integracao: 'C' }))
            .toEqual({ OBSERVACOES: 'B', OBSERVACOES2: 'A', COMPLEMENTO: '' });
    });
    test('telefone de preenchimento e documento', () => {
        expect(pedidos.telefoneValido('(00)0000-0000')).toBe('');
        expect(pedidos.telefoneValido('1111111111')).toBe('');
        expect(pedidos.telefoneValido('(47) 99999-1234')).toBe('(47) 99999-1234');
        expect(pedidos.formatarDocumento('11222333000181')).toBe('11.222.333/0001-81');
        expect(pedidos.formatarDocumento('12345678909')).toBe('123.456.789-09');
    });
    test('configuração que não importa nada é recusada', () => {
        expect(() => pedidos.conferirConfiguracao({ ativo: true, processadoPor: 'DESKTOP' })).toThrow(/desktop/);
        expect(() => pedidos.conferirConfiguracao({ ativo: true, processadoPor: 'WEB', statusOrcamentoDemander: null, statusPedidoDemander: null, importarPedidos: true }))
            .toThrow(/status/);
    });
});
