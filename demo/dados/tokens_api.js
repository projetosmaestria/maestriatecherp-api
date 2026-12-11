// Parâmetros > Parâmetros da API (chamado 52429), para os prints da wiki:
//   - "Loja virtual Exemplo": token de integração com o usuário "Integração loja virtual" (consulta clientes, produtos
//     e pedidos de venda e inclui pedido, só na empresa 1), limite de 120 por minuto, validade daqui a 6 meses e
//     usado pela troca por JWT (último uso preenchido);
//   - "Marketplace Exemplo": token de integração com o usuário "Integração marketplace", restrito a um IP fictício,
//     validade daqui a 10 dias (aparece em amarelo e entra no aviso do sino) e ainda usado com o token direto, dentro
//     do prazo de troca;
//   - "ERP antigo Exemplo": token de aplicação com recursos marcados nas colunas do desktop (clientes e produtos),
//     para o print do "Converter em token de integração".
// Gravados pela API (POST /parametros_api/), para o histórico ser o real. Pode rodar sozinho (bancos demo já gerados):
// node demo/dados/tokens_api.js
const u = require('./util');

const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function usuarioIntegracao(nome, permissoes, filiais) {
  const r = await u.api('POST', '/parametros_api/colaborador_integracao', { nome });
  const codigo = Number(r.codigo);
  if (permissoes.length) {
    await u.sql(`INSERT IGNORE INTO ${u.T('principal', 'permissoes')} (VENDEDOR, OPCOES, MODULO_ID)
      SELECT ?, f.ITEM_IDX, i.modulo_id FROM ${u.T('principal', 'permissoes_funcoes')} f
      LEFT JOIN ${u.T('principal', 'permissoes_item')} i ON i.id = f.PERMISSOES_ITEM_ID WHERE f.ITEM_IDX IN (?)`, [codigo, permissoes]);
  }
  for (const f of filiais) await u.sql(`INSERT IGNORE INTO ${u.T('principal', 'usuario_filial')} (LIG_ID_USUARIO, LIG_ID_FILIAL) VALUES (?, ?)`, [codigo, f]);
  return codigo;
}

async function criarIntegracao(descricao, colaborador, extras = {}) {
  // A resposta traz o token uma única vez (o banco guarda só o hash)
  const r = await u.api('POST', '/parametros_api/', {
    descricao, tipo: 'INTEGRACAO', ativo: 'S', colaborador_id: colaborador, situacoes_compra: ['AI'], situacoes_venda: ['AI'], ...extras,
  });
  return { id: Number(r.id), token: r.token };
}

async function usar(token, { direto = false } = {}) {
  if (direto) return fetch(`${u.API}/produto/?limit=1`, { headers: { 'token-api-sax': token } });
  const troca = await (await fetch(`${u.API}/auth/integracao`, { method: 'POST', headers: { 'token-api-sax': token } })).json();
  if (!troca.auth) throw new Error(`troca do token recusada: ${troca.message}`);
  return fetch(`${u.API}/produto/?limit=1`, { headers: { 'x-access-token': troca.token } });
}

async function gerar(ctx) {
  const [col] = await u.sql(`SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'parametro_api_sax' AND COLUMN_NAME = 'TIPO'`, [`${u.PREFIXO}_principal`]);
  if (!Number(col.qtd)) {
    const aviso = 'tokens da API: o banco demo não tem as colunas de scripts_banco/script_token_api_usuario.sql';
    if (ctx) ctx.avisos.push(aviso); else console.warn(aviso);
    return [];
  }
  // Tokens herdados da base de testes ("LOCAL DEV ..."; um deles cita um cliente): descrição genérica para os prints
  await u.sql(`UPDATE ${u.T('principal', 'parametro_api_sax')} SET DESCRICAO = CONCAT('Ambiente de testes ', ID) WHERE ID > 1 AND DESCRICAO LIKE 'LOCAL DEV%'`);
  const loja = await usuarioIntegracao('Integração loja virtual', ['001.01', '009.01', '019.03', '017.05'], [1]);
  const lojaToken = await criarIntegracao('Loja virtual Exemplo', loja, { validade: dia(180), limite_minuto: '120' });
  await usar(lojaToken.token);

  const mkt = await usuarioIntegracao('Integração marketplace', ['009.01', '019.03'], [1, 2]);
  // IP do demo liberado junto com o fictício, para o token direto registrar o uso
  const mktToken = await criarIntegracao('Marketplace Exemplo', mkt, { validade: dia(10), ips_permitidos: '200.150.10.20, 127.0.0.1, ::1', direto_ate: dia(60) });
  await usar(mktToken.token, { direto: true });
  await u.api('PUT', `/parametros_api/${mktToken.id}`, {
    descricao: 'Marketplace Exemplo', ativo: 'S', colaborador_id: mkt, validade: dia(10), ips_permitidos: '200.150.10.20', direto_ate: dia(60),
    situacoes_compra: ['AI'], situacoes_venda: ['AI'],
  });

  const antigo = await u.api('POST', '/parametros_api/', { descricao: 'ERP antigo Exemplo', tipo: 'APLICACAO', ativo: 'S', situacoes_compra: ['AI'], situacoes_venda: ['AI'] });
  await u.sql(`UPDATE ${u.T('principal', 'parametro_api_sax')} SET CLIENTE_GET = 'S', CLIENTE_POST = 'S', CLIENTE_PUT = 'S', PRODUTO_GET = 'S' WHERE ID = ?`, [Number(antigo.id)])
    .catch(() => {});

  const feitos = [lojaToken.id, mktToken.id, Number(antigo.id)];
  if (ctx) ctx.contagem['tokens da API'] = feitos.length;
  return feitos;
}

module.exports = { gerar };

if (require.main === module) {
  u.prepararApi().then(() => gerar(null)).then((l) => { console.log('Tokens:', l); return u.fechar(); }).catch((e) => { console.error(e); process.exit(1); });
}
