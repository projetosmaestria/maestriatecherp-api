module.exports.pedido_detalhes = function(pedido, loja) {
    let data_cadastro = pedido.data_cadastro.split('-').reverse().join('/')

    let html = '<!DOCTYPE html><html lang="pt-br"><body>' +
        'Olá, ' + pedido.cliente.apelido + ',<br>' +
        'Segue abaixo, detalhes do seu pedido ' + loja + ':<br>' +
        '<br>' +
        '<strong>Código:</strong> ' + pedido.codigo + '<br>' +
        '<strong>Vendedor:</strong> ' + pedido.vendedor.nome + '<br>' +
        '<strong>Logradouro:</strong> ' + pedido.logradouro + '<br>' +
        '<strong>Número:</strong> ' + pedido.numero + '<br>' +
        '<strong>Complemento:</strong> ' + pedido.complemento + '<br>' +
        '<strong>Bairro:</strong> ' + pedido.bairro + '<br>' +
        '<strong>Cidade:</strong> ' + pedido.cidade + ' - ' + pedido.estado + '<br>' +
        '<strong>CEP:</strong> ' + pedido.cep + '<br>'
        
        // '<strong>Total em serviços:</strong> R$ ' + parseFloat(pedido.total_servico).toFixed(2).replace('.',',') + '<br>' +
        // '<strong>Desconto em serviços:</strong> R$ ' + parseFloat(pedido.desconto_servico).toFixed(2).replace('.',',') + '<br>' +

        if (pedido.produtos.length > 0) {
            html += '<strong>Total em produtos:</strong> R$ ' + parseFloat(pedido.total_produtos).toFixed(2).replace('.',',') + '<br>' +
            '<strong>Desconto em produto:</strong> R$ ' + parseFloat(pedido.desconto_produto).toFixed(2).replace('.',',') + '<br>'
        }

        html += '<strong>Valor do frete:</strong> R$ ' + parseFloat(pedido.valor_frete).toFixed(2).replace('.',',') + '<br>' +
        '<strong>Outras despesas:</strong> R$ ' + parseFloat(pedido.outras_despesas).toFixed(2).replace('.',',') + '<br>' +
        '<strong>Total geral:</strong> R$ ' + parseFloat(pedido.total_geral).toFixed(2).replace('.',',') + '<br>' +
        '<strong>Data de cadastro:</strong> ' + data_cadastro + ' às ' + pedido.hora_cadastro + '<br>'

        if (pedido.observacoes.length > 0) '<strong>Observações:</strong> ' + pedido.observacoes + '<br>'
        if (pedido.observacoes2.length > 0) '<strong>Observações 2:</strong> ' + pedido.observacoes2 + '<br>'

        html += '<h2>Produtos</h2>' 
        if (pedido.produtos.length > 0) {
            html += '<table border=1 cellspacing=0><thead><tr>' +
                    '<th></th>' +
                    '<th>Produto</th>' +
                    '<th>Unid.</th>' +
                    '<th>Quant.</th>' +
                    '<th>Val. Unit.</th>' +
                    '<th>Desc</th>' +
                    '<th>Total</th>' +
                    '</tr></thead>'

            pedido.produtos.map(produto=>{
                html += '<tr>' +
                  '<td>' + produto.sequencia + '</td>' +
                  '<td>' + produto.produto.descricao + '</td>' +
                  '<td>' + produto.unidade + '</td>' +
                  '<td>' + produto.quantidade + '</td>' +
                  '<td>R$ ' + parseFloat(produto.unitario).toFixed(2).replace('.',',') + '</td>' +
                  '<td>R$ ' + parseFloat(produto.desconto).toFixed(2).replace('.',',') + '</td>' +
                  '<td>R$ ' + parseFloat(produto.total_liq).toFixed(2).replace('.',',') + '</td>' +
                '</tr>'
            })
            
            html += '</table>'
        }


        html += '<h2>Parcelas</h2>' 
        if (pedido.produtos.length > 0) {
            html += '<table border=1 cellspacing=0><thead><tr>' +
                  '<th></th>' +
                  '<th>Valor</th>' +
                  '<th>Vencimento</th>' +
                  '<th>Tp. Pag.</th>' +
                  '</tr></thead>'

            pedido.parcelas.map(parcela=>{
                html += '<tr>' +
                  '<td>' + parcela.parcela + '</td>' +
                  '<td>R$ ' + parseFloat(parcela.valor).toFixed(2).replace('.',',') + '</td>' +
                  '<td>' + parcela.vencimento.split('-').reverse().join('/') + '</td>' +
                  '<td>' + parcela.tipo_receb.nome + '</td>' +
                '</tr>'
            })
            
            html += '</table>'
        }
      
    html += '</body></html>'

    return html
}
