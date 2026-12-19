const crypto = require('crypto');

/*
 * Demander — leitor do arquivo de exportação (o mesmo que o desktop lê em uArquivoDemander.pas).
 *
 * Uma linha por registro, campos separados por "|", decimal com ponto, datas "aaaa-mm-dd hh:nn:ss":
 *   1ª linha  cabeçalho: descrição | id | data da requisição | data do arquivo  (pela ServiceAPI: "HEADER VIA API|1|0|0")
 *   16        pedido
 *   17        item do pedido (pertence ao último 16 lido)
 *   18        cliente
 * Os índices dos campos são os do desktop (levantamento, seção "Arquivo"). Campos que o SAX não usa não são lidos.
 */

class ErroArquivo extends Error {}

const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => { const n = parseInt(texto(v), 10); return Number.isFinite(n) ? n : 0; };
const decimal = (v) => {
    const t = texto(v);
    if (!t) return 0;
    // Como o desktop (StrToFloat2TrocaDecimal): o separador decimal é o ponto; aceita vírgula também
    const n = Number(t.includes(',') && !t.includes('.') ? t.replace(',', '.') : t.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
};
const p2 = (x) => String(x).padStart(2, '0');

/** "aaaa-mm-dd[ hh:nn:ss]" ou "dd/mm/aaaa[ hh:nn:ss]" → "aaaa-mm-dd hh:nn:ss" (ou null). */
function dataHora(v) {
    const t = texto(v);
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
        if (m[1] < '1900') return null;
        return `${m[1]}-${m[2]}-${m[3]} ${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}`;
    }
    m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
        if (m[3] < '1900') return null;
        return `${m[3]}-${m[2]}-${m[1]} ${p2(m[4] || '0')}:${m[5] || '00'}:${m[6] || '00'}`;
    }
    return null;
}

const campos = (linha) => String(linha).split('|');
const tipoDaLinha = (linha) => inteiro(String(linha).slice(0, 2));

function lerPedido(c) {
    return {
        identificador: inteiro(c[1]),
        forma_pagamento: texto(c[3]),
        condicao_pagamento: texto(c[4]),
        status: inteiro(c[5]),
        filial: inteiro(c[6]),
        cliente_demander: inteiro(c[7]),
        documento: texto(c[8]),
        lista_preco: texto(c[9]),
        vendedor: inteiro(c[10]),
        numero: inteiro(c[12]),
        ordem_compra: texto(c[14]),
        emissao: dataHora(c[15]),
        valor_produtos: decimal(c[16]),
        observacao_interna: texto(c[21]),
        tipo_pedido: inteiro(c[25]),
        previsao_entrega: dataHora(c[26]),
        valor_frete: decimal(c[31]),
        valor_total: decimal(c[32]),
        cancelado: inteiro(c[36]) === 1,
        observacao_cliente: texto(c[37]),
        valor_desconto: decimal(c[40]),
        transportadora: texto(c[44]),
        peso_bruto: decimal(c[56]),
        peso_liquido: decimal(c[57]),
        observacao_integracao: texto(c[61]),
        despesas_acessorias: decimal(c[72]),
        itens: [],
    };
}

function lerItem(c) {
    return {
        produto: texto(c[2]),
        total_com_desconto: decimal(c[6]),
        unitario_sem_desconto: decimal(c[7]),
        unitario_com_desconto: decimal(c[8]),
        quantidade: decimal(c[9]),
        observacao: texto(c[11]),
        unitario_lista: decimal(c[29]),
        taxa_adicional: decimal(c[30]),
        frete: decimal(c[36]),
    };
}

function lerCliente(c) {
    return {
        codigo_demander: inteiro(c[1]),
        documento: texto(c[2]),
        cidade_codigo: inteiro(c[8]),
        razao_social: texto(c[10]),
        fantasia: texto(c[11]),
        tipo_pessoa: texto(c[12]).toUpperCase(),
        rg_ie: texto(c[14]),
        telefone: texto(c[15]),
        telefone2: texto(c[16]),
        email: texto(c[17]),
        email_nfe: texto(c[18]),
        email_financeiro: texto(c[19]),
        endereco: texto(c[21]),
        bairro: texto(c[22]),
        cep: texto(c[23]),
        uf: texto(c[24]).toUpperCase(),
        numero: inteiro(c[28]) ? String(inteiro(c[28])) : '',
        complemento: texto(c[29]),
        ie_pessoa_fisica: texto(c[36]),
    };
}

/** Separa o conteúdo em linhas (sem as vazias). */
function linhasDo(conteudo) {
    const lista = Array.isArray(conteudo) ? conteudo : String(conteudo ?? '').split(/\r?\n/);
    return lista.map((l) => String(l ?? '').replace(/\r$/, '')).filter((l) => l.trim() !== '');
}

/**
 * Lê o arquivo. Devolve { cabecalho: { descricao, id, data_requisicao, data_arquivo }, pedidos, clientes } — cada pedido
 * com os seus itens e as linhas originais (linhas: o 16, os 17 e o 18 do cliente dele), para guardar e reprocessar.
 */
function ler(conteudo, { semCabecalho = false } = {}) {
    const linhas = linhasDo(conteudo);
    if (!linhas.length) return { cabecalho: null, pedidos: [], clientes: [] };
    let inicio = 0;
    let cabecalho = null;
    if (!semCabecalho && ![16, 17, 18].includes(tipoDaLinha(linhas[0]))) {
        const c = campos(linhas[0]);
        cabecalho = { descricao: texto(c[0]), id: texto(c[1]), data_requisicao: dataHora(c[2]), data_arquivo: dataHora(c[3]) };
        inicio = 1;
    }
    const pedidos = [];
    const clientes = [];
    for (let i = inicio; i < linhas.length; i += 1) {
        const linha = linhas[i];
        const tipo = tipoDaLinha(linha);
        if (tipo === 16) {
            pedidos.push({ ...lerPedido(campos(linha)), linhas: [linha] });
        } else if (tipo === 17) {
            const atual = pedidos[pedidos.length - 1];
            if (!atual) throw new ErroArquivo(`linha ${i + 1}: item (registro 17) antes de qualquer pedido`);
            atual.itens.push(lerItem(campos(linha)));
            atual.linhas.push(linha);
        } else if (tipo === 18) {
            clientes.push({ ...lerCliente(campos(linha)), linha });
        }
    }
    // Cada pedido leva a linha do seu cliente (pelo código da Demander ou pelo CPF/CNPJ), para reprocessar sozinho
    const soDigitos = (d) => texto(d).replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    for (const p of pedidos) {
        const cli = clientes.find((c) => (p.cliente_demander && c.codigo_demander === p.cliente_demander))
            || clientes.find((c) => soDigitos(c.documento) && soDigitos(c.documento) === soDigitos(p.documento));
        if (cli) { p.cliente = cli; p.linhas.push(cli.linha); }
    }
    return { cabecalho, pedidos, clientes };
}

/** SHA-1 das linhas do pedido (igual = nada mudou na Demander desde a última leitura). */
function assinatura(linhas) {
    return crypto.createHash('sha1').update(linhasDo(linhas).join('\n')).digest('hex');
}

/** Conteúdo baixado → texto: UTF-8, ou Latin-1 quando o UTF-8 não é válido (o desktop lia como ANSI). */
function decodificar(buffer) {
    if (typeof buffer === 'string') return buffer;
    const utf8 = Buffer.from(buffer).toString('utf8');
    return utf8.includes('\uFFFD') ? Buffer.from(buffer).toString('latin1') : utf8;
}

module.exports = { ler, assinatura, decodificar, dataHora, decimal, linhasDo, ErroArquivo };
