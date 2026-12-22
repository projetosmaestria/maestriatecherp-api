// Parâmetros e Configurações > telas do Supervisor: relatórios impressos nos últimos dias (Eventos de impressão), custos
// e preços alterados, com uma compra e a composição do custo médio (Eventos de custos e preços), acessos do SAX desktop e
// o limite da licença (Usuários logados), grupos das empresas 1 e 2 (Grupos de produtos por empresa) e o espelho dos
// CT-e com duas colunas a menos (Atualizar tabelas espelho). Dados fictícios.
// Reexecutável: apaga o que ele mesmo gravou (reconhecido pelo computador, pelo hash e pelo código dos registros).
const u = require('./util');

const COMPUTADORES = ['PCP-01', 'PCP-02', 'EXPEDICAO-01', 'PRODUCAO-03'];
const RELATORIOS = ['Ordem de produção', 'Ordem de produção - Ficha de corte', 'Etiquetas da ordem de produção', 'Requisição de materiais'];
const USUARIOS = [1, 2, 3, 5, 7];
const DOCUMENTO_DA_COMPRA = 20134; // entrada criada por dados/compras_acoes.js, com o histórico do custo médio

async function impressoes(ctx) {
  const T = u.T('principal', 'impressao_relatorios');
  await u.sql(`DELETE FROM ${T} WHERE COMPUTADOR IN (?)`, [COMPUTADORES]);
  const linhas = Array.from({ length: 48 }, (_, i) => ({
    USUARIO_ID: USUARIOS[i % USUARIOS.length], MODULO: 'PCP', DESCRICAO_RELATORIO: RELATORIOS[(i * 3) % RELATORIOS.length],
    DATA_IMPRESSAO: `${u.dia(-Math.floor((47 - i) / 6))} ${String(7 + Math.floor((i % 6) / 2)).padStart(2, '0')}:${String((i % 2) * 30 + ((i * 17) % 30)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`,
    COMPUTADOR: COMPUTADORES[i % COMPUTADORES.length], REGISTRO_ID: String(1010 + (i % 17)),
  }));
  await u.inserir('principal', 'impressao_relatorios', linhas);
  ctx.contagem['Eventos de impressão'] = linhas.length;
}

// Origem, tabela, variação do custo e do preço e horário de cada alteração do dia
const ALTERACOES = [
  ['FE', 1, 1.04, 1.03, '07:42:10'], ['FE', 2, 1.04, 1.03, '07:42:10'], ['RA', 1, 1, 1.05, '08:15:32'], ['P', 1, 1, 0.98, '08:47:51'], ['RC', 3, 1.02, 1.02, '09:33:05'],
];
const ORIGEM_MARCADA = 0.777; // INDICE dos eventos gerados aqui, para apagá-los ao rodar de novo

async function custos(ctx) {
  const T = u.T('xlog', 'log_prod');
  await u.sql(`DELETE FROM ${T} WHERE INDICE = ?`, [ORIGEM_MARCADA]);
  const produtos = await u.sql(`SELECT CODIGO, CUSTO_MEDIO + 0e0 custo FROM ${u.T('publico', 'cad_prod')} WHERE CODIGO IN (3, 5, 8, 9, 28, 41) AND CUSTO_MEDIO > 0`);
  const linhas = [];
  for (let atras = 5; atras >= 0; atras -= 1) {
    ALTERACOES.forEach(([origem, tabela, custo, preco, hora], i) => {
      const p = produtos[(i + atras) % produtos.length];
      const medio = Number((p.custo * custo * (1 + (5 - atras) / 100)).toFixed(2));
      linhas.push({
        DATA: u.dia(-atras), HORA: hora, PRODUTO: p.CODIGO, TABELA: tabela, USUARIO: USUARIOS[(i + atras) % USUARIOS.length],
        CHAVE_ORIGEM: origem === 'FE' ? DOCUMENTO_DA_COMPRA : 0, ORIGEM: origem, CUSTO_MEDIO: medio, ULT_CUSTO: Number((medio * 1.01).toFixed(2)),
        PRECO: Number((medio * 1.65 * preco).toFixed(2)), COMP_MARGEM: 9.5, LBV: 30, INDICE: ORIGEM_MARCADA,
        ...(origem === 'P' ? { PROMOCAO: Number((medio * 1.5).toFixed(2)), VALID_PROM: u.dia(20) } : {}),
      });
    });
  }
  await u.inserir('xlog', 'log_prod', linhas);
  // Impostos e frete na compra, para a composição do custo médio ter o que mostrar
  await u.sql(`UPDATE ${u.T('principal', 'historico_custo_produto')} SET VALOR_DESCONTO = ROUND(VALOR_UNITARIO * 0.02, 2), VALOR_COFINS = ROUND(VALOR_UNITARIO * 0.076, 2),
    VALOR_PIS = ROUND(VALOR_UNITARIO * 0.0165, 2), VALOR_ICMS = ROUND(VALOR_UNITARIO * 0.12, 2), VALOR_IPI = ROUND(VALOR_UNITARIO * 0.05, 2), VALOR_FRETE = ROUND(VALOR_UNITARIO * 0.03, 2)
    WHERE FATURAMENTO_ID = ?`, [DOCUMENTO_DA_COMPRA]);
  ctx.contagem['Eventos de custos e preços'] = linhas.length;
}

async function acessos(ctx) {
  await u.sql(`DELETE FROM ${u.T('principal', 'empresa_acesso')} WHERE HASH LIKE 'demo-%'`);
  // [usuário, módulo, dias atrás, segundos atrás, IP]
  const lista = [[2, 7, 0, 0, '10.0.0.21'], [3, 7, 0, 8, '10.0.0.22'], [5, 7, 0, 5400, '10.0.0.23'], [4, 2, 0, 12, '10.0.0.31'], [7, 4, 0, 9000, '10.0.0.41'], [6, 5, 1, 0, '10.0.0.51'], [8, 2, 4, 0, '10.0.0.32']];
  for (const [usuario, modulo, dias, segundos, ip] of lista) {
    await u.sql(`INSERT INTO ${u.T('principal', 'empresa_acesso')} (LIG_ID_USUARIO, HASH, DATA, HORA, TIPO_MODULO, LIG_ID_EMPRESA, IP)
      SELECT ?, ?, DATE(x.visto), TIME(x.visto), ?, 1, ? FROM (SELECT NOW() - INTERVAL ? SECOND visto) x`, [usuario, `demo-${ip}`, String(modulo), ip, dias * 86400 + segundos]);
  }
  await u.sql(`DELETE FROM ${u.T('principal', 'empresas_liberacao')} WHERE LIG_ID_EMPRESA = 1`);
  await u.inserir('principal', 'empresas_liberacao', [{ LIG_ID_EMPRESA: 1, VERIFICACAO_DATA: u.dia(0), VENDA_USERS: 10, FINANCEIRO_USERS: 5, COMPRA_USERS: 3, PPCP_USERS: 4, CRM_BI_USERS: 2 }]);
  ctx.contagem['Acessos do SAX desktop'] = lista.length;
}

async function grupos(ctx) {
  const lista = [[1, 1], [1, 5], [1, 10], [2, 14], [2, 15]];
  await u.sql(`DELETE FROM ${u.T('principal', 'empresas_grupos')} WHERE EMPRESA_ID IN (1, 2)`);
  await u.inserir('principal', 'empresas_grupos', lista.map(([EMPRESA_ID, GRUPO_ID]) => ({ EMPRESA_ID, GRUPO_ID })));
  ctx.contagem['Grupos de produtos por empresa'] = lista.length;
}

/** Tira do espelho dos CT-e as duas últimas colunas da origem, como numa base que ainda não foi atualizada. */
async function espelho(ctx) {
  const colunas = async (tabela) => (await u.sql(`SHOW COLUMNS FROM ${u.T('principal', tabela)}`)).map((c) => c.Field);
  const noEspelho = new Set(await colunas('cad_cte_espelho'));
  const retirar = (await colunas('cad_cte')).slice(-2).filter((c) => noEspelho.has(c));
  if (retirar.length) await u.sql(`ALTER TABLE ${u.T('principal', 'cad_cte_espelho')} ${retirar.map((c) => `DROP COLUMN \`${c}\``).join(', ')}`);
  ctx.contagem['Colunas a acrescentar no espelho dos CT-e'] = retirar.length;
}

async function gerar(ctx) {
  const etapas = [['impressao_relatorios', impressoes], ['historico_custo_produto', custos], ['empresa_acesso', acessos], ['empresas_grupos', grupos], ['cad_cte_espelho', espelho]];
  for (const [tabela, etapa] of etapas) {
    if (await u.existeTabela('principal', tabela)) await etapa(ctx);
    else ctx.avisos.push(`Telas do Supervisor: o banco demo não tem a tabela ${tabela}.`);
  }
}

module.exports = { gerar };
