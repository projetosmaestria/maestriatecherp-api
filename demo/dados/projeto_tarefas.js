// Projetos > Tarefas (gestão de projetos, etapa 1): tarefas, subtarefas e marco do projeto "Implantação das lojas do Norte
// do Paraná" (criado por ./projetos), gravados pela API para a linha do tempo, os avisos e o histórico serem reais:
//  - "Levantamento das lojas" concluída; "Instalações elétricas" com três subtarefas (quadro concluído, cabeamento em
//    andamento com auxiliar e horas, iluminação a fazer esperando o quadro e o cabeamento);
//  - "Compra do mobiliário" impedida (urgente), "Treinamento da equipe" atrasada, "Comunicação visual" em revisão;
//  - marco "Inauguração das lojas" com as predecessoras;
//  - uma tarefa sem fase (atividade) e uma cancelada;
//  - linha do tempo (etapa 2): comentários com menções, fotos (geradas aqui, sem dado real) e uma planilha na
//    "Compra do mobiliário" e no "Cabeamento de rede e dados", cada um escrito pelo próprio colaborador.
// Permissões (1045): Carla (2) consulta, inclui e altera; Rafael (3) consulta e altera (é auxiliar); Juliana (4) só
// consulta (é interessada); Marcos (5) sem a 1045 (prints do "Acesso Negado").
// Reexecutável: as tarefas que já existem no projeto não são criadas de novo. Avulso: node demo/dados/projeto_tarefas.js
const u = require('./util');

const PROJETO = 'Implantação das lojas do Norte do Paraná';
const [CARLA, RAFAEL, JULIANA, MARCOS] = [2, 3, 4, 5];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'projeto_tarefa'))) {
    ctx.avisos.push('Tarefas de projeto: rode api/scripts_banco/script_projetos_tarefas.sql na base demo.');
    return 0;
  }
  const [projeto] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [PROJETO]);
  if (!projeto) {
    ctx.avisos.push(`Tarefas de projeto: projeto "${PROJETO}" não encontrado (rode antes ./projetos).`);
    return 0;
  }
  const p = projeto.c;

  // Permissões dos colaboradores fictícios
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (?, ?, ?, ?) AND OPCOES LIKE '1045.%'`, [CARLA, RAFAEL, JULIANA, MARCOS]);
  await u.inserir('principal', 'permissoes', [
    ...['1045.01', '1045.02', '1045.03', '1045.05'].map((OPCOES) => ({ VENDEDOR: CARLA, OPCOES })),
    ...['1045.01', '1045.03'].map((OPCOES) => ({ VENDEDOR: RAFAEL, OPCOES })),
    { VENDEDOR: JULIANA, OPCOES: '1045.01' },
  ]);

  // Fases: as duas primeiras atividades do projeto (criadas aqui quando não há)
  let fases = (await u.sql(`SELECT ID_ATIVIDADE c FROM ${T('publico', 'projeto_atividades')} WHERE LIG_ID_PROJETO = ? ORDER BY ID_ATIVIDADE LIMIT 2`, [p])).map((l) => l.c);
  for (const descricao of ['Obras e instalações', 'Montagem e inauguração'].slice(fases.length)) {
    fases.push(u.idDe(await u.api('POST', '/projeto_atividade', { descricao, projeto_id: p, data_inicio_estimado: u.dia(-30), data_fim_estimado: u.dia(30) }), 'id_atividade'));
  }
  const [obras, montagem] = fases;

  const existentes = new Map((await u.sql(`SELECT ID id, TITULO t FROM ${T('publico', 'projeto_tarefa')} WHERE PROJETO_ID = ?`, [p])).map((l) => [l.t, l.id]));
  let criadas = 0;
  const tarefa = async (titulo, corpo, situacao) => {
    if (existentes.has(titulo)) return existentes.get(titulo);
    const r = await u.api('POST', '/projeto_tarefa', { titulo, projeto_id: p, ...corpo });
    const id = u.idDe(r, 'id');
    if (situacao) {
      for (const s of situacao) {
        const atual = await u.api('GET', `/projeto_tarefa/${id}`);
        await u.api('PUT', `/projeto_tarefa/${id}/situacao`, { situacao: s, versao: atual.versao });
      }
    }
    existentes.set(titulo, id);
    criadas++;
    return id;
  };

  const levantamento = await tarefa('Levantamento das lojas', {
    atividade_id: obras, responsavel_id: CARLA, prioridade: 3, inicio_previsto: u.dia(-40), fim_previsto: u.dia(-30), horas_previstas: 16,
    descricao: 'Visitar os três pontos, medir as áreas e fotografar as fachadas.', interessados: [JULIANA],
  }, ['E', 'C']);
  const eletrica = await tarefa('Instalações elétricas', {
    atividade_id: obras, responsavel_id: CARLA, prioridade: 3, interessados: [JULIANA],
    descricao: 'Adequar a parte elétrica das três lojas ao projeto aprovado pela concessionária.',
    dependencias: [{ predecessora_id: levantamento, tipo: 'TI' }],
  });
  const quadro = await tarefa('Quadro de distribuição', {
    pai_id: eletrica, responsavel_id: RAFAEL, inicio_previsto: u.dia(-25), fim_previsto: u.dia(-15), horas_previstas: 24,
  }, ['E', 'C']);
  const cabeamento = await tarefa('Cabeamento de rede e dados', {
    pai_id: eletrica, responsavel_id: RAFAEL, prioridade: 2, inicio_previsto: u.dia(-12), fim_previsto: u.dia(6), horas_previstas: 40, percentual: 45,
    auxiliares: [{ colaborador_id: CARLA, horas_alocadas: 12 }],
  }, ['E']);
  await tarefa('Iluminação das vitrines', {
    pai_id: eletrica, responsavel_id: RAFAEL, inicio_previsto: u.dia(7), fim_previsto: u.dia(12), horas_previstas: 16,
    dependencias: [{ predecessora_id: quadro, tipo: 'TI' }, { predecessora_id: cabeamento, tipo: 'TI', defasagem_dias: 1 }],
  });
  const mobiliario = await tarefa('Compra do mobiliário', {
    atividade_id: montagem, responsavel_id: CARLA, prioridade: 4, inicio_previsto: u.dia(-10), fim_previsto: u.dia(5), horas_previstas: 8,
    descricao: 'Aguardando a aprovação do orçamento pela diretoria (fornecedor pediu revisão do frete).',
    auxiliares: [{ colaborador_id: RAFAEL, horas_alocadas: 4 }], interessados: [JULIANA],
  }, ['E', 'I']);
  const treinamento = await tarefa('Treinamento da equipe de vendas', {
    atividade_id: montagem, responsavel_id: JULIANA, prioridade: 3, inicio_previsto: u.dia(-8), fim_previsto: u.dia(-2), horas_previstas: 20,
    auxiliares: [{ colaborador_id: CARLA, horas_alocadas: 6 }],
  }, ['E']);
  const visual = await tarefa('Comunicação visual das fachadas', {
    atividade_id: montagem, responsavel_id: CARLA, inicio_previsto: u.dia(-6), fim_previsto: u.dia(3), horas_previstas: 12, percentual: 90,
  }, ['E', 'R']);
  await tarefa('Inauguração das lojas', {
    atividade_id: montagem, tipo: 'M', responsavel_id: CARLA, fim_previsto: u.dia(20), prioridade: 4, interessados: [JULIANA, RAFAEL],
    dependencias: [{ predecessora_id: mobiliario }, { predecessora_id: treinamento }, { predecessora_id: visual }],
  });
  await tarefa('Contratar seguro das lojas', { responsavel_id: CARLA, fim_previsto: u.dia(15), prioridade: 2 });
  await tarefa('Aluguel de gerador provisório', { atividade_id: obras, responsavel_id: RAFAEL, fim_previsto: u.dia(-20) }, ['X']);

  // Uma alteração para o histórico (descrição e prazo)
  const atual = await u.api('GET', `/projeto_tarefa/${treinamento}`);
  if (!/turno/.test(atual.descricao || '')) {
    await u.api('PUT', `/projeto_tarefa/${treinamento}`, { versao: atual.versao, descricao: 'Dois encontros por turno, com o manual das vendas e o caixa.' });
  }
  await linhaDoTempo(ctx, { mobiliario, cabeamento });
  ctx.contagem['Tarefas de projeto'] = criadas;
  return criadas;
}

// ---------- Linha do tempo: comentários, menções e arquivos (etapa 2) ----------

/** Foto fictícia: um desenho simples em SVG convertido em JPEG (nenhuma imagem real). */
async function foto(titulo, cor, detalhe) {
  const sharp = require('sharp');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000">
    <rect width="1600" height="1000" fill="${cor}"/>
    <rect x="160" y="420" width="1280" height="420" rx="24" fill="#ffffff" opacity="0.18"/>
    <rect x="240" y="500" width="360" height="260" rx="12" fill="#ffffff" opacity="0.35"/>
    <rect x="660" y="500" width="360" height="260" rx="12" fill="#ffffff" opacity="0.35"/>
    <rect x="1080" y="500" width="280" height="260" rx="12" fill="#ffffff" opacity="0.35"/>
    <text x="160" y="250" font-family="Helvetica, Arial, sans-serif" font-size="88" font-weight="700" fill="#ffffff">${titulo}</text>
    <text x="160" y="340" font-family="Helvetica, Arial, sans-serif" font-size="48" fill="#ffffff" opacity="0.85">${detalhe}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
}

async function comentar(usuario, tarefaId, texto, mencoes = [], arquivos = []) {
  const { gerar, tokenAplicacao } = require('../token');
  const form = new FormData();
  form.append('texto', texto);
  form.append('mencoes', JSON.stringify(mencoes));
  for (const a of arquivos) form.append('arquivos', new Blob([a.dados], { type: a.tipo }), a.nome);
  const r = await fetch(`${u.API}/projeto_tarefa/${tarefaId}/comentarios`, {
    method: 'POST', body: form, headers: { 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(usuario) },
  });
  if (!r.ok) u.falhas.push(`Comentário na tarefa ${tarefaId} -> ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

async function linhaDoTempo(ctx, { mobiliario, cabeamento }) {
  if (!(await u.existeTabela('publico', 'projeto_anexo'))) {
    ctx.avisos.push('Linha do tempo: rode api/scripts_banco/script_projetos_linha_tempo.sql na base demo.');
    return;
  }
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('publico', 'projeto_registro')} WHERE TAREFA_ID IN (?, ?) AND TIPO = 'C' AND COALESCE(APAGADO, 'N') <> 'S'`, [mobiliario, cabeamento]);
  if (Number(qtd)) return; // já gerado
  const planilha = Buffer.from('Item;Quantidade;Valor unitário\nBalcão de atendimento;3;4.850,00\nGôndola de parede;12;1.320,00\nCadeira giratória;9;690,00\n', 'utf8');

  await comentar(CARLA, mobiliario, 'Recebi o orçamento revisado do fornecedor. O **frete** caiu de R$ 2.400 para R$ 1.650, mas o prazo de entrega passou para _15 dias_.\n- Balcões: 3\n- Gôndolas: 12\n- Cadeiras: 9', [],
    [{ nome: 'orcamento-mobiliario.csv', tipo: 'text/csv', dados: planilha }]);
  await comentar(CARLA, mobiliario, '@Rafael Tavares Lima consegue conferir se as medidas das gôndolas batem com a planta da loja de Londrina?', [RAFAEL]);
  await comentar(RAFAEL, mobiliario, '@Carla Menezes Duarte conferi na loja hoje: cabem as 12 gôndolas, mas a do canto precisa ser 20 cm menor. Seguem as fotos.', [CARLA], [
    { nome: 'parede-gondolas.jpg', tipo: 'image/jpeg', dados: await foto('Parede das gôndolas', '#5b7a8c', 'Loja Londrina · medição de 4,80 m') },
    { nome: 'canto-loja.jpg', tipo: 'image/jpeg', dados: await foto('Canto da loja', '#7d8b6a', 'Coluna a 60 cm da parede') },
  ]);
  await comentar(JULIANA, mobiliario, 'Combinei com a diretoria: a aprovação do orçamento sai na quinta. @Carla Menezes Duarte aviso assim que assinarem.', [CARLA]);

  await comentar(RAFAEL, cabeamento, 'Passagem dos cabos concluída na loja de Maringá. Falta a certificação dos pontos.', [], [
    { nome: 'rack-maringa.jpg', tipo: 'image/jpeg', dados: await foto('Rack de rede', '#375265', 'Loja Maringá · 24 pontos') },
  ]);
  await comentar(CARLA, cabeamento, 'Ótimo! @Rafael Tavares Lima registre as horas da certificação quando terminar, por favor.', [RAFAEL]);
  ctx.contagem['Comentários de tarefas'] = 6;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Tarefas de projeto: ${ctx.contagem['Tarefas de projeto'] || 0} tarefa(s) criada(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
