// PPCP > Cadastros > Horários de trabalho (tela nova; API /horario_trabalho): 3 horários FICTÍCIOS gravados pela API
// (histórico de alterações real):
//   1 Comercial (segunda a sexta, 8h às 17h): o horário que o gerador do PPCP (dados/ppcp.js) põe em todas as células e
//     recursos — os turnos são preenchidos aqui (em uso: exclusão bloqueada, "Células/Recursos que usam");
//   Dois turnos (6h às 22h): segunda a sexta 06:00–14:00 e 14:00–22:00 com pausas de 15 min, sábado de manhã; sem uso;
//   Noturno (22h às 6h): domingo a quinta 22:00–06:00 com intervalo depois da meia-noite; inativado numa alteração.
// Reexecutável: procura cada horário pela descrição e altera o que já existe.
//   node demo/dados/ppcp_horarios.js
const u = require('./util');

const turno = (entrada, saida, intervalo_inicio = '', intervalo_fim = '') => ({ entrada, saida, intervalo_inicio, intervalo_fim });
const semana = (dias, turnos) => Object.fromEntries(dias.map((d) => [d, turnos]));
const UTEIS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta'];

const HORARIOS = [
  {
    codigo: 1, descricao: 'Comercial (segunda a sexta, 8h às 17h)',
    dias: semana(UTEIS, [turno('08:00', '17:00', '12:00', '13:00')]),
  },
  {
    descricao: 'Dois turnos (6h às 22h)',
    dias: { ...semana(UTEIS, [turno('06:00', '14:00', '10:00', '10:15'), turno('14:00', '22:00', '18:00', '18:15')]), sabado: [turno('06:00', '12:00')] },
  },
  {
    descricao: 'Noturno (22h às 6h)', inativar: true,
    dias: semana(['domingo', 'segunda', 'terca', 'quarta', 'quinta'], [{}, {}, turno('22:00', '06:00', '02:00', '03:00')]),
  },
];

async function gerar(ctx = {}) {
  const lista = await u.api('GET', '/horario_trabalho/?limit=-1&ativo=');
  const porDescricao = Object.fromEntries((lista.data || []).map((h) => [String(h.descricao).trim().toLowerCase(), h.codigo]));
  const codigos = [];
  for (const h of HORARIOS) {
    const corpo = { descricao: h.descricao, ativo: 'S', dias: h.dias };
    const existente = h.codigo || porDescricao[h.descricao.toLowerCase()];
    const r = existente ? await u.api('PUT', `/horario_trabalho/${existente}`, corpo) : await u.api('POST', '/horario_trabalho/', corpo);
    const codigo = u.idDe(r);
    if (h.inativar) await u.api('PUT', `/horario_trabalho/${codigo}`, { ...corpo, ativo: 'N' });
    codigos.push(codigo);
  }
  if (ctx.contagem) ctx.contagem['horários de trabalho (PPCP)'] = codigos.length;
  return `horários ${codigos.join(', ')}`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Horários de trabalho: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
