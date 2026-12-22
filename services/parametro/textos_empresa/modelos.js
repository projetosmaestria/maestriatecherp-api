/*
 * Textos sugeridos (HTML) para começar a configuração, oferecidos na tela. O do holerite também é o usado na impressão
 * enquanto a empresa não configurar o dela.
 */
const ASSINATURA = (nome) => `<div style="margin-top: 60px; text-align: center">
  <div style="border-top: 1px solid #000; width: 60%; margin: 0 auto; padding-top: 4px">${nome}</div>
</div>`;

const declaracao = `<h2 style="text-align: center">DECLARAÇÃO</h2>
<p style="text-align: right">»C5[000]</p>
<p>À<br><b>»A1[000]</b><br>CPF/CNPJ »A8[000]<br>»A3[000] - »A4[000]<br>»A6[000]/»A7[000]</p>
<p style="text-align: justify; line-height: 1.6"><b>»B4[000]</b>, estabelecida em »B6[000], »B7[000], »B9[000]/»C0[000], declara, para fins de não incidência na fonte da CSLL, da COFINS e da contribuição para o PIS/Pasep, que ... (complete com o texto orientado pela contabilidade).</p>
${ASSINATURA('»B4[000]')}`;

const recibo = `<table width="100%" style="border-collapse: collapse"><tr>
  <td><b>»C0[000]</b><br>CNPJ »C2[000]<br>»C4[000] - »C5[000] - »C6[000]/»C7[000]<br>»C9[000]</td>
  <td style="text-align: right"><span style="font-size: 16pt"><b>RECIBO</b></span><br><b>R$ »A0[000]</b></td>
</tr></table>
<p style="text-align: justify; line-height: 1.7">Recebi(emos) de <b>»A3[000]</b>, CPF/CNPJ »A4[000], a importância de <b>R$ »A0[000]</b> (»A1[000]), referente a »A2[000].</p>
<p>Para clareza, firmo(amos) o presente.</p>
<p style="text-align: right">»C6[000]/»C7[000], »D3[000].</p>
${ASSINATURA('»B1[000]<br>CPF/CNPJ »B2[000]')}`;

const termo = `<h2 style="text-align: center">TERMO DE »C0[000]</h2>
<p style="text-align: justify; line-height: 1.8">Contém este livro »B4[000] folhas numeradas, do número 1 ao »B4[000], e serviu para o registro de »B5[000], modelo »B2[000], número de ordem »B3[000], do estabelecimento abaixo identificado.</p>
<p><b>»A0[000]</b><br>»A2[000] - »A3[000]<br>»A5[000]/»A6[000] - CEP »A4[000]</p>
<p>»A5[000]/»A6[000], »B1[000].</p>
${ASSINATURA('»A0[000]')}`;

const CELULA = 'style="border: 1px solid #999; padding: 3px 5px"';
const VALOR = 'style="border: 1px solid #999; padding: 3px 5px; text-align: right"';
const holerite = `<table width="100%" style="border-collapse: collapse; font-size: 9pt">
<tr><td colspan="4" ${CELULA}><b>»I9[000]</b><br>CNPJ »J6[000] - »J1[000] - »J4[000]/»J5[000]</td><td ${VALOR}><b>RECIBO DE PAGAMENTO DE SALÁRIO</b><br>Competência »H9[000]</td></tr>
<tr><td colspan="4" ${CELULA}>Funcionário<br><b>»A0[000] - »A1[000]</b></td><td ${VALOR}>Salário base<br><b>»I0[000]</b></td></tr>
<tr><td ${CELULA}><b>Código</b></td><td ${CELULA}><b>Descrição</b></td><td ${CELULA}><b>Referência</b></td><td ${VALOR}><b>Vencimentos</b></td><td ${VALOR}><b>Descontos</b></td></tr>
»»[ITEM]
<tr><td ${CELULA}>»B2[000]</td><td ${CELULA}>»B3[000]</td><td ${CELULA}>»B4[000]</td><td ${VALOR}>»B5[000]</td><td ${VALOR}>»B6[000]</td></tr>
<tr><td colspan="3" ${CELULA}><b>Totais</b></td><td ${VALOR}><b>»I6[000]</b></td><td ${VALOR}><b>»I7[000]</b></td></tr>
<tr><td colspan="4" ${VALOR}><b>Valor líquido</b></td><td ${VALOR}><b>»I8[000]</b></td></tr>
<tr><td ${CELULA}>INSS<br>»I3[000]</td><td ${CELULA}>Base do IRRF<br>»I4[000]</td><td ${CELULA}>Faixa do IRRF<br>»I5[000]</td><td ${VALOR}>FGTS<br>»I1[000]</td><td ${VALOR}>FGTS do mês<br>»I2[000]</td></tr>
</table>
<p style="font-size: 9pt">Declaro ter recebido a importância líquida discriminada neste recibo.</p>
<table width="100%" style="font-size: 9pt; margin-top: 40px"><tr><td>Data: ____/____/________</td><td style="text-align: right">_____________________________________________<br>»A1[000]</td></tr></table>`;

const notificacao_tarefa = `<p>Olá, <b>»D02[000]</b>.</p>
<p>Você está envolvido no lote de tarefas <b>»A00[000] - »A02[000]</b> (»C01[000]).</p>
<p>»A01[000]</p>
<p>Início previsto: »A04[000]<br>Término previsto: »A05[000]<br>Situação: »A03[000]</p>
<p>Em caso de dúvida, fale com »B01[000]: »B07[000], »B05[000].</p>`;

module.exports = { declaracao, recibo, termo, holerite, notificacao_tarefa };
