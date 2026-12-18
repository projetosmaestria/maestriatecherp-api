// Simulador da API v1 da Loja Integrada (api.awsli.com.br) para o ambiente demo e os testes (dados fictícios; nada sai
// da máquina). Nenhum teste do SAX Web chama a Loja Integrada de verdade.
// Sobe junto com a API demo (subir.sh); a integração Loja Integrada da empresa 1 do demo aponta a URL para cá
// (demo/dados/lojaintegrada.js).
// Sozinho: node demo/lojaintegrada_simulado.js [porta]   (padrão 3095)
// Nos testes: const sim = require('./demo/lojaintegrada_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Base /v1/ (também /api/v1/). Autenticação na query string de toda chamada, como a loja:
//   ?format=json&chave_api=<CHAVE_API>&chave_aplicacao=<CHAVE_APLICACAO>  — outra chave → 401 (corpo vazio, como a loja).
// Rotas imitadas (formato da documentação da Loja Integrada; paginação limit/offset com meta { limit, offset, next, previous, total_count }):
//   GET  pedido/search/?since_atualizado=AAAA-MM-DDTHH:MM:SS&situacao_id=&limit=&offset=   resumo dos pedidos alterados
//   GET  pedido/:numero                               pedido completo (cliente, endereço, itens, envios, pagamentos)
//   PUT  situacao/pedido/:numero { codigo }           muda a situação (código inexistente → 400)
//   PUT  pedido_envio/:id { objeto }                  código de rastreio do envio
//   POST integration/pedido/nf  (multipart)           nota fiscal do pedido (sale_number, invoice_number, serie, url, date)
//   PUT  produto_estoque/:id { gerenciado, situacao_em_estoque, quantidade }
//   PUT  produto_preco/:id { cheio, custo, promocional }
//   GET  produto_estoque/:id | produto_preco/:id
//   GET  situacao/ | pagamento/                       situações de pedido e formas de pagamento da loja
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500, demorarMs },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...campos } (acrescenta pedido fictício; devolve o pedido),
//   POST /_simulador/pedido/:numero { ...campos } (altera um pedido: situacao: 'pedido_pago', ...; data_modificacao = agora).
const http = require('http');

const CHAVE_API = 'chave-api-ficticia-lojaintegrada';
const CHAVE_APLICACAO = 'chave-aplicacao-ficticia-lojaintegrada';

const p2 = (n) => String(n).padStart(2, '0');
// Horário de Brasília (a loja devolve sem fuso), com microssegundos como a API
const dataLoja = (ms = Date.now()) => {
  const d = new Date(ms - 3 * 3600000);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}.000000`;
};
const r2 = (v) => Math.round(v * 100) / 100;

const SITUACOES = [
  { id: 2, codigo: 'aguardando_pagamento', nome: 'Aguardando pagamento', aprovado: false, cancelado: false, final: false },
  { id: 3, codigo: 'pagamento_em_analise', nome: 'Pagamento em análise', aprovado: false, cancelado: false, final: false },
  { id: 4, codigo: 'pedido_pago', nome: 'Pedido pago', aprovado: true, cancelado: false, final: false },
  { id: 15, codigo: 'pedido_em_separacao', nome: 'Pedido em separação', aprovado: true, cancelado: false, final: false },
  { id: 11, codigo: 'pedido_enviado', nome: 'Pedido enviado', aprovado: true, cancelado: false, final: false },
  { id: 14, codigo: 'pedido_entregue', nome: 'Pedido entregue', aprovado: true, cancelado: false, final: true },
  { id: 8, codigo: 'pedido_cancelado', nome: 'Pedido cancelado', aprovado: false, cancelado: true, final: true },
  { id: 7, codigo: 'pagamento_devolvido', nome: 'Pagamento devolvido', aprovado: false, cancelado: true, final: true },
  { id: 9, codigo: 'pedido_efetuado', nome: 'Pedido efetuado', aprovado: false, cancelado: false, final: false },
];
const PAGAMENTOS = [
  { id: 1, codigo: 'pagsegurov2', nome: 'PagSeguro', ativo: true },
  { id: 2, codigo: 'mercadopagov1', nome: 'Mercado Pago', ativo: true },
  { id: 3, codigo: 'pagali-pix', nome: 'PIX', ativo: true },
  { id: 4, codigo: 'boleto', nome: 'Boleto bancário', ativo: true },
  { id: 5, codigo: 'deposito', nome: 'Depósito bancário', ativo: false },
];
const FORMAS_ENVIO = {
  pac: { id: 1, code: 'pac', nome: 'Correios PAC', tipo: 'correios' },
  sedex: { id: 2, code: 'sedex', nome: 'Correios SEDEX', tipo: 'correios' },
  motoboy: { id: 3, code: 'motoboy', nome: 'Motoboy', tipo: 'personalizado' },
};

// CPF com dígitos verificadores válidos gerado de um número (fictício)
function cpfFicticio(n) {
  const base = String(300000000 + n * 7919).slice(0, 9).split('').map(Number);
  const dv = (nums, peso) => { const s = nums.reduce((a, d, i) => a + d * (peso - i), 0) % 11; return s < 2 ? 0 : 11 - s; };
  const d1 = dv(base, 10);
  const d2 = dv([...base, d1], 11);
  return [...base, d1, d2].join('');
}

const CLIENTES = [
  { nome: 'Lívia Fictícia Moraes', email: 'livia.ficticia@exemplo.com.br', sexo: 'f', data_nascimento: '1991-04-12', telefone_celular: '11987650001', cidade: 'São Paulo', estado: 'SP', cep: '01310100', endereco: 'Avenida Paulista', bairro: 'Bela Vista' },
  { nome: 'Otávio Exemplo Prado', email: 'otavio.exemplo@exemplo.com.br', sexo: 'm', data_nascimento: '1985-09-30', telefone_celular: '41998760002', cidade: 'Curitiba', estado: 'PR', cep: '80010000', endereco: 'Rua XV de Novembro', bairro: 'Centro' },
  { nome: 'Helena Demonstração Reis', email: 'helena.demo@exemplo.com.br', sexo: 'f', data_nascimento: '1979-01-22', telefone_celular: '51991230003', cidade: 'Porto Alegre', estado: 'RS', cep: '90010150', endereco: 'Rua dos Andradas', bairro: 'Centro Histórico' },
];

/** Monta um pedido completo no formato da Loja Integrada. itens: [{ produto (id da loja), sku, nome, quantidade, preco }]. */
function montarPedido(numero, opcoes = {}) {
  const c = CLIENTES[(numero - 1) % CLIENTES.length];
  const cpf = opcoes.cpf || cpfFicticio(numero);
  const itens = (opcoes.itens || [{ produto: 501, sku: 'LI-CAM-001', nome: 'Camiseta algodão fictícia', quantidade: 1, preco: 79.9 }]).map((i, k) => ({
    id: numero * 100 + k + 1, pedido: `/api/v1/pedido/${numero}`, produto: `/api/v1/produto/${i.produto}`, produto_pai: null,
    sku: i.sku, nome: i.nome, tipo: 'normal', quantidade: String(Number(i.quantidade).toFixed(3)),
    preco_cheio: String(Number(i.cheio || i.preco).toFixed(4)), preco_venda: String(Number(i.preco).toFixed(4)), preco_custo: null, preco_promocional: null,
    preco_subtotal: String(r2(i.preco * i.quantidade).toFixed(4)), peso: '0.300', altura: 5, largura: 20, profundidade: 30, disponibilidade: 0,
  }));
  const subtotal = r2(itens.reduce((a, i) => a + Number(i.preco_subtotal), 0));
  const frete = opcoes.frete !== undefined ? opcoes.frete : 19.9;
  const desconto = opcoes.desconto || 0;
  const total = opcoes.total !== undefined ? opcoes.total : r2(subtotal + frete - desconto);
  const situacao = SITUACOES.find((s) => s.codigo === (opcoes.situacao || 'pedido_pago')) || SITUACOES[2];
  const forma = PAGAMENTOS.find((p) => p.codigo === (opcoes.pagamento || 'pagsegurov2')) || PAGAMENTOS[0];
  const envio = FORMAS_ENVIO[opcoes.envio || 'pac'] || FORMAS_ENVIO.pac;
  const agora = dataLoja();
  return {
    numero, id_anymarket: null, id_externo: null, resource_uri: `/api/v1/pedido/${numero}`,
    data_criacao: opcoes.data_criacao || agora, data_modificacao: agora, data_expiracao: null, peso_real: '0.300',
    situacao: { ...situacao, resource_uri: `/api/v1/situacao/${situacao.id}` },
    utm_campaign: null, valor_subtotal: String(subtotal.toFixed(2)), valor_envio: String(Number(frete).toFixed(2)),
    valor_desconto: String(Number(desconto).toFixed(2)), valor_total: String(Number(total).toFixed(2)),
    cupom_desconto: opcoes.cupom ? { id: 10, codigo: opcoes.cupom, descricao: 'Cupom fictício', tipo: 'porcentagem', valor: '5.00' } : null,
    cliente: {
      id: 9000 + numero, resource_uri: `/api/v1/cliente/${9000 + numero}`, nome: c.nome, email: c.email, sexo: c.sexo, data_nascimento: c.data_nascimento,
      cpf: opcoes.cnpj ? null : cpf, cnpj: opcoes.cnpj || null, razao_social: opcoes.cnpj ? `${c.nome} Comércio Fictício Ltda` : null,
      telefone_principal: null, telefone_celular: c.telefone_celular, situacao: 'aprovado',
    },
    endereco_entrega: {
      id: 7000 + numero, tipo: opcoes.cnpj ? 'PJ' : 'PF', nome: c.nome, cpf: opcoes.cnpj ? null : cpf, cnpj: opcoes.cnpj || null, rg: null, ie: null,
      endereco: c.endereco, numero: String(100 + numero), complemento: numero % 2 ? 'Sala 12' : '', bairro: c.bairro, cidade: c.cidade, estado: c.estado,
      cep: c.cep, pais: 'Brasil', referencia: '', razao_social: null,
    },
    itens,
    envios: [{
      id: 8000 + numero, objeto: null, prazo: opcoes.prazo || 5, valor: String(Number(frete).toFixed(2)), data_criacao: agora, data_modificacao: agora,
      forma_envio: envio,
    }],
    pagamentos: [{
      id: 6000 + numero, banco: null, codigo_retorno_gateway: null, mensagem_gateway: null, transacao_id: `TX-FICT-${numero}`,
      valor: String(Number(total).toFixed(2)), valor_pago: situacao.aprovado ? String(Number(total).toFixed(2)) : '0.00',
      pagamento_tipo: forma.codigo === 'boleto' ? 'boleto' : (forma.codigo === 'pagali-pix' ? 'pix' : 'cartao'),
      forma_pagamento: { id: forma.id, codigo: forma.codigo, nome: forma.nome, resource_uri: `/api/v1/pagamento/${forma.id}` },
      parcelamento: { numero_parcelas: opcoes.parcelas || 1, valor_parcela: String(r2(total / (opcoes.parcelas || 1)).toFixed(2)) },
    }],
  };
}

function dadosIniciais() {
  return {
    pedidos: [],
    proximo: 1001,
    estoque: {}, // id → { gerenciado, situacao_em_estoque, quantidade }
    precos: {}, // id → { cheio, custo, promocional }
    notas: [], // { sale_number, invoice_number, serie, url, date }
    rastreios: {}, // envio id → objeto
  };
}

function criar() {
  let dados = dadosIniciais();
  let config = { falhar429: 0, falhar500: 0, demorarMs: 0 };
  let chamadas = [];
  let porta = 0;

  const enviar = (res, status, corpo) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(corpo === undefined || corpo === null ? '' : JSON.stringify(corpo));
  };
  const ok = (res, corpo) => enviar(res, 200, corpo);
  const erro = (res, status, mensagem) => enviar(res, status, mensagem ? { error_message: mensagem } : null);
  const pagina = (lista, q, base) => {
    const limit = Math.min(50, Math.max(1, Number(q.get('limit')) || 20));
    const offset = Math.max(0, Number(q.get('offset')) || 0);
    const objects = lista.slice(offset, offset + limit);
    const next = offset + limit < lista.length ? `/api/v1/${base}?limit=${limit}&offset=${offset + limit}` : null;
    return { meta: { limit, offset, next, previous: offset ? `/api/v1/${base}?limit=${limit}&offset=${Math.max(0, offset - limit)}` : null, total_count: lista.length }, objects };
  };
  const resumoPedido = (p) => ({
    numero: p.numero, resource_uri: p.resource_uri, data_criacao: p.data_criacao, data_modificacao: p.data_modificacao,
    situacao: p.situacao, valor_total: p.valor_total, cliente: p.cliente.resource_uri,
  });

  // multipart/form-data simples (campos de texto)
  function lerMultipart(texto, tipo) {
    const m = String(tipo || '').match(/boundary=(?:"([^"]+)"|([^;]+))/);
    if (!m) return {};
    const campos = {};
    for (const parte of texto.split(`--${m[1] || m[2]}`)) {
      const x = parte.match(/name="([^"]+)"\r?\n\r?\n([\s\S]*?)\r?\n?$/);
      if (x) campos[x[1]] = x[2].replace(/\r?\n$/, '');
    }
    return campos;
  }

  async function tratar(req, res, texto) {
    const url = new URL(req.url, 'http://local');
    const M = req.method;
    if (url.pathname.startsWith('/_simulador/')) {
      const corpo = texto ? JSON.parse(texto) : {};
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return ok(res, { ...dados, config, chamadas });
      if (c === 'config' && M === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (c === 'reiniciar' && M === 'POST') { dados = dadosIniciais(); chamadas = []; config = { falhar429: 0, falhar500: 0, demorarMs: 0 }; return ok(res, { ok: true }); }
      if (c === 'pedido' && M === 'POST') {
        const p = montarPedido(dados.proximo++, corpo);
        dados.pedidos.push(p);
        return ok(res, p);
      }
      const x = c.match(/^pedido\/(\d+)$/);
      if (x && M === 'POST') {
        const p = dados.pedidos.find((y) => y.numero === Number(x[1]));
        if (!p) return erro(res, 404, 'Pedido não encontrado');
        const { situacao, ...resto } = corpo;
        Object.assign(p, resto);
        if (situacao) {
          const s = SITUACOES.find((y) => y.codigo === situacao);
          if (s) {
            p.situacao = { ...s, resource_uri: `/api/v1/situacao/${s.id}` };
            p.pagamentos.forEach((pg) => { pg.valor_pago = s.aprovado ? pg.valor : '0.00'; });
          }
        }
        p.data_modificacao = dataLoja();
        return ok(res, p);
      }
      return erro(res, 404, 'Rota do simulador desconhecida');
    }

    const rota = url.pathname.replace(/^\/api/, '').replace(/^\/v1\//, '').replace(/\/+$/, '');
    if (!url.pathname.replace(/^\/api/, '').startsWith('/v1/')) return erro(res, 404);
    const q = url.searchParams;
    chamadas.push({ metodo: M, rota, query: Object.fromEntries([...q.entries()].filter(([k]) => !k.startsWith('chave_'))), corpo: texto && !texto.startsWith('--') ? texto.slice(0, 500) : null });
    if (config.demorarMs) await new Promise((ok2) => setTimeout(ok2, config.demorarMs));
    if (q.get('chave_api') !== CHAVE_API || q.get('chave_aplicacao') !== CHAVE_APLICACAO) return erro(res, 401);
    if (config.falhar429 > 0) { config.falhar429 -= 1; res.setHeader('Retry-After', '1'); return erro(res, 429, 'Limite de requisições excedido'); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return erro(res, 500, 'Erro interno simulado'); }

    let x;
    if (M === 'GET' && rota === 'pedido/search') {
      let lista = [...dados.pedidos];
      const desde = q.get('since_atualizado');
      if (desde) lista = lista.filter((p) => p.data_modificacao.slice(0, 19) >= desde.slice(0, 19));
      const situacaoId = Number(q.get('situacao_id'));
      if (situacaoId) lista = lista.filter((p) => p.situacao.id === situacaoId);
      lista.sort((a, b) => a.numero - b.numero);
      return ok(res, pagina(lista.map(resumoPedido), q, 'pedido/search/'));
    }
    if (M === 'GET' && (x = rota.match(/^pedido\/(\d+)$/))) {
      const p = dados.pedidos.find((y) => y.numero === Number(x[1]));
      return p ? ok(res, p) : erro(res, 404);
    }
    if (M === 'PUT' && (x = rota.match(/^situacao\/pedido\/(\d+)$/))) {
      const p = dados.pedidos.find((y) => y.numero === Number(x[1]));
      if (!p) return erro(res, 404);
      const corpo = texto ? JSON.parse(texto) : {};
      const s = SITUACOES.find((y) => y.codigo === corpo.codigo);
      if (!s) return erro(res, 400, `Situação ${corpo.codigo} não existe`);
      p.situacao = { ...s, resource_uri: `/api/v1/situacao/${s.id}` };
      p.data_modificacao = dataLoja();
      return ok(res, p.situacao);
    }
    if (M === 'PUT' && (x = rota.match(/^pedido_envio\/(\d+)$/))) {
      const id = Number(x[1]);
      const p = dados.pedidos.find((y) => y.envios.some((e) => e.id === id));
      if (!p) return erro(res, 404);
      const corpo = texto ? JSON.parse(texto) : {};
      const e = p.envios.find((y) => y.id === id);
      e.objeto = corpo.objeto || null;
      dados.rastreios[id] = e.objeto;
      return ok(res, e);
    }
    if (M === 'POST' && rota === 'integration/pedido/nf') {
      const campos = lerMultipart(texto, req.headers['content-type']);
      const p = dados.pedidos.find((y) => y.numero === Number(campos.sale_number));
      if (!p) return erro(res, 404, 'Pedido não encontrado');
      if (!campos.invoice_number || !campos.access_key) return erro(res, 400, 'Campos obrigatórios: access_key e invoice_number');
      dados.notas.push({ sale_number: Number(campos.sale_number), invoice_number: campos.invoice_number, serie: campos.serie, url: campos.url, date: campos.date, access_key: campos.access_key });
      return enviar(res, 201, { ok: true });
    }
    if ((x = rota.match(/^produto_estoque\/(\d+)$/))) {
      if (M === 'GET') return dados.estoque[x[1]] ? ok(res, dados.estoque[x[1]]) : erro(res, 404);
      if (M === 'PUT') {
        if (Number(x[1]) >= 990000) return erro(res, 404);
        const corpo = texto ? JSON.parse(texto) : {};
        dados.estoque[x[1]] = { ...(dados.estoque[x[1]] || {}), ...corpo };
        return ok(res, dados.estoque[x[1]]);
      }
    }
    if ((x = rota.match(/^produto_preco\/(\d+)$/))) {
      if (M === 'GET') return dados.precos[x[1]] ? ok(res, dados.precos[x[1]]) : erro(res, 404);
      if (M === 'PUT') {
        if (Number(x[1]) >= 990000) return erro(res, 404);
        const corpo = texto ? JSON.parse(texto) : {};
        dados.precos[x[1]] = { ...(dados.precos[x[1]] || {}), ...corpo };
        return ok(res, dados.precos[x[1]]);
      }
    }
    if (M === 'GET' && rota === 'situacao') return ok(res, pagina(SITUACOES, q, 'situacao/'));
    if (M === 'GET' && rota === 'pagamento') return ok(res, pagina(PAGAMENTOS, q, 'pagamento/'));
    return erro(res, 404);
  }

  const servidor = http.createServer((req, res) => {
    let texto = '';
    req.on('data', (c) => { texto += c; });
    req.on('end', () => {
      tratar(req, res, texto).catch((e) => erro(res, 500, e.message));
    });
  });

  return {
    ouvir: (p = 0) => new Promise((pronto) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; pronto(porta); })),
    fechar: () => new Promise((pronto) => servidor.close(() => pronto())),
    estado: () => ({ dados, config, chamadas, porta }),
  };
}

module.exports = { criar, dadosIniciais, montarPedido, cpfFicticio, CHAVE_API, CHAVE_APLICACAO, SITUACOES, PAGAMENTOS };

if (require.main === module) {
  const p = Number(process.argv[2]) || 3095;
  criar().ouvir(p).then((x) => console.log(`Loja Integrada simulada em http://127.0.0.1:${x}/v1/`));
}
