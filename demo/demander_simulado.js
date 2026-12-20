// Simulador da exportação de pedidos da Demander (portal B2B) para o ambiente demo e os testes (dados fictícios; nada
// sai da máquina). Nenhum teste do SAX Web chama a Demander de verdade.
// Sobe junto com a API demo (subir.sh); a integração Demander da empresa 1 do demo aponta a URL para cá
// (demo/dados/demander.js).
// Sozinho: node demo/demander_simulado.js [porta]   (padrão 3083)
// Nos testes: const sim = require('./demo/demander_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Como a Demander (docs/integracao_demander/levantamento.md):
//   GET /exportacao_dados.php/?token=<TOKEN>&periodoInicial=aaaa-mm-dd hh:nn:ss   → no corpo, a URL do arquivo
//   GET /arquivo/<id>.txt                                                         → o arquivo (cabeçalho + 16/17/18)
//   Token diferente → 401. Limite de 2 chamadas a cada 300 s por token (429), desligado por padrão (config limite: true).
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { limite, falhar500, token },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...campos } (acrescenta um pedido fictício; devolve o número),
//   POST /_simulador/pedido/:numero { ...campos } (altera um pedido: status, cancelado...; alterado = agora),
//   POST /_simulador/pronta-entrega { destino, usuario, senha, numero } (envia o pedido ao SAX como a "pronta entrega" da
//   Demander: POST no destino com Basic auth e { arquivo: [linhas 16/17/18] }; devolve { status, corpo } da resposta).
const http = require('http');

const TOKEN = 'token-ficticio-demander';
const p2 = (n) => String(n).padStart(2, '0');
const agora = (ms = Date.now()) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};
const r2 = (v) => Math.round(v * 100) / 100;

/** Linha "tipo|..." com os campos nos índices do layout da Demander (os demais vazios). */
function linha(tipo, campos) {
  const max = Math.max(...Object.keys(campos).map(Number), 1);
  const lista = Array.from({ length: max + 1 }, (_, i) => (i === 0 ? String(tipo) : ''));
  for (const [i, v] of Object.entries(campos)) lista[Number(i)] = v === null || v === undefined ? '' : String(v);
  return lista.join('|');
}

/** Pedido fictício → linhas 16, 17... e 18 do cliente. */
function linhasDoPedido(p) {
  const itens = p.itens.map((it, i) => {
    const com = it.unitario_com_desconto ?? it.unitario;
    const sem = it.unitario_sem_desconto ?? it.unitario;
    return linha(17, {
      1: p.numero * 100 + i + 1, 2: it.produto, 3: p.numero, 6: r2(com * it.quantidade).toFixed(2), 7: sem.toFixed(4), 8: com.toFixed(4),
      9: it.quantidade, 10: p.identificador, 11: it.observacao || '', 29: (it.unitario_lista ?? sem).toFixed(4), 30: '0.00', 36: '0.00',
    });
  });
  const produtos = r2(p.itens.reduce((s, it) => s + (it.unitario_com_desconto ?? it.unitario) * it.quantidade, 0));
  const total = r2(produtos + (p.frete || 0));
  const c = p.cliente;
  return [
    linha(16, {
      1: p.identificador, 2: p.numero, 3: p.forma_pagamento, 4: p.condicao_pagamento, 5: p.status, 6: 1, 7: c.codigo, 8: c.documento,
      9: p.lista_preco || '', 10: p.vendedor, 12: p.numero, 14: p.ordem_compra || '', 15: p.emissao, 16: produtos.toFixed(2), 17: produtos.toFixed(2),
      21: p.observacao_interna || '', 25: p.tipo_pedido || 0, 26: p.previsao || '', 31: (p.frete || 0).toFixed(2), 32: total.toFixed(2), 33: 'CIF',
      36: p.cancelado ? 1 : 0, 37: p.observacao_cliente || '', 39: '0.00', 40: '0.00', 44: p.transportadora || '', 56: '0.00', 57: '0.00',
      61: p.observacao_integracao || '', 72: '0.00',
    }),
    ...itens,
    linha(18, {
      1: c.codigo, 2: c.documento, 3: p.condicao_pagamento, 4: p.forma_pagamento, 6: p.vendedor, 8: c.cidade || '', 9: 1, 10: c.razao, 11: c.fantasia,
      12: c.documento.replace(/\D/g, '').length === 11 ? 'F' : 'J', 14: c.ie || '', 15: c.telefone || '', 16: c.celular || '', 17: c.email || '',
      18: c.email || '', 19: '', 20: c.contato || '', 21: c.endereco, 22: c.bairro, 23: c.cep, 24: c.uf, 25: '', 26: 1, 27: 0, 28: c.numero || 0,
      29: c.complemento || '', 36: '', 37: c.codigo,
    }),
  ];
}

/** Envia o pedido ao SAX como a Demander faz na "pronta entrega" (corpo { arquivo: [linhas] }, Basic auth). */
async function enviarProntaEntrega(destino, usuario, senha, pedido) {
  const r = await fetch(destino, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${usuario}:${senha}`).toString('base64')}` },
    body: JSON.stringify({ arquivo: linhasDoPedido(pedido) }),
  });
  const texto = await r.text();
  let corpo; try { corpo = JSON.parse(texto); } catch (e) { corpo = texto; }
  return { status: r.status, corpo };
}

function criar() {
  const estado = { pedidos: [], config: { limite: false, falhar500: false, token: TOKEN }, chamadas: [], arquivos: new Map(), proximoNumero: 70001 };
  const reiniciar = () => {
    estado.pedidos = []; estado.chamadas = []; estado.arquivos = new Map(); estado.proximoNumero = 70001;
    estado.config = { limite: false, falhar500: false, token: TOKEN };
  };
  const responder = (res, status, corpo, tipo = 'text/plain; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': tipo });
    res.end(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
  };
  const corpoJson = (req) => new Promise((ok) => {
    let t = '';
    req.on('data', (c) => { t += c; });
    req.on('end', () => { try { ok(t ? JSON.parse(t) : {}); } catch (e) { ok({}); } });
  });

  function novoPedido(campos = {}) {
    const numero = campos.numero || estado.proximoNumero++;
    const p = {
      numero, identificador: campos.identificador || 900000 + numero, status: 1, cancelado: false, emissao: agora(), alterado: agora(),
      forma_pagamento: 1, condicao_pagamento: 1, vendedor: 1, tipo_pedido: 0, itens: [], cliente: null, ...campos,
    };
    p.numero = numero;
    p.alterado = agora();
    estado.pedidos = estado.pedidos.filter((x) => x.numero !== numero).concat(p);
    return p;
  }

  async function tratar(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/_simulador/')) {
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return responder(res, 200, { pedidos: estado.pedidos.length, chamadas: estado.chamadas.length, config: estado.config }, 'application/json');
      if (c === 'reiniciar' && req.method === 'POST') { reiniciar(); return responder(res, 200, { ok: true }, 'application/json'); }
      if (c === 'config' && req.method === 'POST') { Object.assign(estado.config, await corpoJson(req)); return responder(res, 200, estado.config, 'application/json'); }
      if (c === 'pedido' && req.method === 'POST') { const p = novoPedido(await corpoJson(req)); return responder(res, 200, { numero: p.numero }, 'application/json'); }
      if (c === 'pronta-entrega' && req.method === 'POST') {
        const dados = await corpoJson(req);
        const p = estado.pedidos.find((x) => x.numero === Number(dados.numero));
        if (!p || !dados.destino) return responder(res, 404, { erro: 'informe destino e o número de um pedido do simulador' }, 'application/json');
        return responder(res, 200, await enviarProntaEntrega(dados.destino, dados.usuario, dados.senha, p), 'application/json');
      }
      const m = c.match(/^pedido\/(\d+)$/);
      if (m && req.method === 'POST') {
        const atual = estado.pedidos.find((x) => x.numero === Number(m[1]));
        if (!atual) return responder(res, 404, { erro: 'pedido não existe' }, 'application/json');
        const p = novoPedido({ ...atual, ...(await corpoJson(req)), numero: atual.numero });
        return responder(res, 200, { numero: p.numero }, 'application/json');
      }
      return responder(res, 404, { erro: 'rota do simulador não existe' }, 'application/json');
    }
    const arq = url.pathname.match(/^\/arquivo\/(\w+)\.txt$/);
    if (arq) {
      estado.chamadas.push(Date.now()); // o download também conta no limite (2 chamadas = uma leitura)
      const conteudo = estado.arquivos.get(arq[1]);
      return conteudo === undefined ? responder(res, 404, 'arquivo não encontrado') : responder(res, 200, conteudo);
    }
    if (/exportacao_dados\.php\/?$/.test(url.pathname)) {
      const token = url.searchParams.get('token');
      if (token !== estado.config.token) return responder(res, 401, 'Token inválido');
      const instante = Date.now();
      estado.chamadas = estado.chamadas.filter((t) => instante - t < 300000);
      if (estado.config.limite && estado.chamadas.length >= 2) return responder(res, 429, 'Too Many Requests');
      estado.chamadas.push(instante);
      if (estado.config.falhar500) return responder(res, 500, 'Erro interno');
      const desde = (url.searchParams.get('periodoInicial') || '').trim();
      const linhas = [`EXPORTACAO DEMANDER|${instante}|${agora(instante)}|${agora(instante)}`];
      for (const p of estado.pedidos.filter((x) => !desde || x.alterado >= desde)) linhas.push(...linhasDoPedido(p));
      const id = `a${instante.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      estado.arquivos.set(id, `${linhas.join('\r\n')}\r\n`);
      return responder(res, 200, `http://127.0.0.1:${porta}/arquivo/${id}.txt`);
    }
    return responder(res, 404, 'Não encontrado');
  }

  let porta = 0;
  const servidor = http.createServer((req, res) => { tratar(req, res).catch((e) => responder(res, 500, e.message)); });
  return {
    estado, linhasDoPedido, novoPedido, reiniciar, TOKEN,
    ouvir: (p = 0) => new Promise((pronto) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; pronto(porta); })),
    fechar: () => new Promise((pronto) => servidor.close(() => pronto())),
  };
}

module.exports = { criar, linha, linhasDoPedido, enviarProntaEntrega, TOKEN };

if (require.main === module) {
  const p = Number(process.argv[2]) || 3083;
  criar().ouvir(p).then((x) => console.log(`Demander simulada em http://127.0.0.1:${x}/exportacao_dados.php`));
}
