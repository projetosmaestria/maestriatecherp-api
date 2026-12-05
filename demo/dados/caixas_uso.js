// Uso dos caixas/carrinhos na separação (Vendas > Cadastros > Caixas / carrinhos: coluna "Em uso por", prévia e
// histórico de uso): vínculos e desvínculos feitos pela API como o aplicativo faz, cada um com o token do separador
// (colaboradores 2 a 5), para o histórico ter usos reais. Ao fim: CAR-002 em uso pela Carla (2), CAR-005 em uso pelo
// usuário 3 e CAR-008 aguardando conferência (essa fase é gravada pela conferência do SAX Separação; aqui, direto no
// banco). Os demais ficam livres, vários com usos no histórico; CX-001 a CX-005 nunca usados.
// Sozinho: node demo/dados/caixas_uso.js
const u = require('./util');
const { gerar: tokenDe, tokenAplicacao } = require('../token');

async function comoUsuario(usuario, metodo, rota, corpo) {
  const r = await fetch(u.API + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': tokenDe(usuario) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const json = await r.json().catch(() => null);
  if (!r.ok) u.falhas.push(`${metodo} ${rota} (usuário ${usuario}) -> ${r.status}: ${JSON.stringify(json).slice(0, 200)}`);
  return r.ok ? json : null;
}

const vincular = (usuario, codigo, pedido) => comoUsuario(usuario, 'POST', '/caixa_carrinho/vincular', { codigo, empresa_id: 1, pedido_id: pedido });
const desvincular = (usuario) => comoUsuario(usuario, 'POST', '/caixa_carrinho/desvincular', {});

async function gerar(ctx) {
  const T = u.T;
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const pedidos = (await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'cad_orca')} WHERE FILIAL = 1 ORDER BY CODIGO DESC LIMIT 8`)).map((p) => p.codigo);
  if (pedidos.length < 4) return 0;
  const p = (i) => pedidos[i % pedidos.length];

  // Usos já encerrados (carrinho vinculado ao pedido e devolvido depois da separação)
  const ciclos = [[2, 'CAR-001', 0], [3, 'CAR-001', 1], [4, 'CAR-003', 2], [2, 'CAR-003', 3], [5, 'CAR-004', 4], [3, 'CAR-006', 5], [4, 'CAR-008', 6]];
  for (const [usuario, codigo, i] of ciclos) {
    if (await vincular(usuario, codigo, p(i))) await desvincular(usuario);
  }
  // Em uso agora
  await vincular(2, 'CAR-002', p(0));
  await vincular(3, 'CAR-005', p(1));
  // Aguardando conferência: separado no celular pelo usuário 4, à espera do SAX Separação
  if (await vincular(4, 'CAR-008', p(2))) {
    await u.sql(`UPDATE ${T('principal', 'caixa_carrinho')} SET situacao = 'AC' WHERE codigo = 'CAR-008' AND empresa_id = 1`);
  }
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'caixa_carrinho_historico')}`);
  if (ctx && ctx.contagem) ctx.contagem['Usos de caixas/carrinhos'] = Number(qtd);
  return Number(qtd);
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then((qtd) => {
    console.log(`Caixas/carrinhos: ${qtd} uso(s) no histórico`);
    if (u.falhas.length) console.log(u.falhas.join('\n'));
  }).then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
