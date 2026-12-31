import { Row, Text, View, WindowList, useViewport } from 'sinex'

// Standalone release fixture. Match the system ListView's spacer and row geometry.
export default function List() {
  const pad = useViewport().width < 380 ? 14 : 22
  return (
    <View style={{ background: '#f5f7fb', paddingX: pad }}>
      <View style={{ height: pad + 126 }} />
      <WindowList
        count={100000}
        rowHeight={52}
        renderRow={(index) => (
          <Row style={{ height: 50, paddingX: 14, background: '#ffffff', radius: 8 }}>
            <Text style={{ weight: 'bold' }}>{'Record ' + (index + 1)}</Text>
            <Text style={{ textAlign: 'end', color: '#606d83' }}>
              {'ID ' + String(index + 1).padStart(6, '0')}
            </Text>
          </Row>
        )}
      />
    </View>
  )
}
